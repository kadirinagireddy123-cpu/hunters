export function buildStreamlitScript(): string {
  return `"""
Chart Truth Checker — Python + Streamlit Edition
-------------------------------------------------
Run locally:
  pip install streamlit pandas matplotlib google-genai pydantic
  export GEMINI_API_KEY="your-key"
  streamlit run streamlit_chart_checker.py

All math runs in plain Python. Gemini is used strictly to read chart
elements from the uploaded image and phrase explanations naturally.
"""

from __future__ import annotations

import json
import os
from typing import Any

import matplotlib.pyplot as plt
import pandas as pd
import streamlit as st
from google import genai
from google.genai import types


def check_bar_zero_baseline(chart: dict[str, Any], values: list[float]) -> dict[str, Any] | None:
    ctype = chart.get("chartType", "unknown")
    y_axis = chart.get("yAxis", {})
    y_min = y_axis.get("min")

    if ctype == "line":
        if y_min is not None and y_min > 0:
            return {
                "status": "ok",
                "title": "Non-zero Y-axis on a line chart is fine here",
                "chartSuggests": f"Focuses on changes above {y_min}.",
                "dataSays": "Line charts encode position along a scale rather than bar-height totals.",
                "gap": "No bar-truncation distortion.",
            }
        return None

    if ctype not in ("bar", "grouped_bar"):
        return None

    if not y_axis.get("readable") or y_min is None or len(values) < 2:
        return {
            "status": "unverifiable",
            "title": "I can't verify the bar chart baseline",
            "chartSuggests": "Bars compare totals visually.",
            "dataSays": "The Y-axis minimum or bar values could not be read reliably.",
            "gap": "I can't verify this without readable axis ticks.",
        }

    positives = [v for v in values if v > 0]
    if len(positives) < 2:
        return None

    v_low, v_high = min(positives), max(positives)
    if y_min > 0 and (y_min / v_high) > 0.02:
        h_low = v_low - y_min
        h_high = v_high - y_min
        actual_pct = ((v_high - v_low) / v_low) * 100.0
        actual_ratio = v_high / v_low

        if h_low <= 0:
            return {
                "status": "misleading",
                "title": "Bar chart Y-axis does not start at zero",
                "chartSuggests": f"The shorter bar ({v_low}) disappears at the {y_min} floor.",
                "dataSays": f"Values run from {v_low} to {v_high} ({actual_pct:.1f}% difference).",
                "gap": f"Cutting off below {y_min} hides the base of a {actual_pct:.1f}% difference.",
            }

        visual_ratio = h_high / h_low
        if visual_ratio >= actual_ratio * 1.2:
            return {
                "status": "misleading",
                "title": "Bar chart Y-axis does not start at zero",
                "chartSuggests": f"The taller bar looks {visual_ratio:.1f}x taller.",
                "dataSays": f"Real values go from {v_low} to {v_high}, a {actual_pct:.1f}% difference ({actual_ratio:.2f}x).",
                "gap": f"Looks {visual_ratio:.1f}x taller, but the real difference is {actual_pct:.1f}%.",
            }

    return {
        "status": "ok",
        "title": "Bar chart starts at zero",
        "chartSuggests": "Bar heights match true proportions.",
        "dataSays": f"Y-axis starts at {y_min}.",
        "gap": "0% exaggeration.",
    }


def check_axis_geometry(chart: dict[str, Any]) -> list[dict[str, Any]]:
    findings: list[dict[str, Any]] = []
    y_axis = chart.get("yAxis", {})
    ticks = [t for t in y_axis.get("ticks", []) if isinstance(t, (int, float))]

    if y_axis.get("isInverted"):
        findings.append({
            "status": "misleading",
            "title": "Y-axis is flipped upside down",
            "chartSuggests": "Upward movement looks like growth.",
            "dataSays": f"Y-axis runs backwards: {ticks}.",
            "gap": "Visual direction is inverted.",
        })

    if chart.get("xOrderInverted"):
        findings.append({
            "status": "misleading",
            "title": "X-axis time order is reversed",
            "chartSuggests": "Left-to-right implies forward progression.",
            "dataSays": f"Labels appear reversed: {chart.get('xLabels', [])}.",
            "gap": "Trend direction is visually flipped.",
        })

    if len(ticks) >= 3:
        diffs = [abs(ticks[i + 1] - ticks[i]) for i in range(len(ticks) - 1)]
        pos_diffs = [d for d in diffs if d > 0]
        if len(pos_diffs) >= 2 and max(pos_diffs) / min(pos_diffs) > 1.25:
            findings.append({
                "status": "misleading",
                "title": "Uneven gaps on the Y-axis",
                "chartSuggests": "Gridlines look evenly spaced.",
                "dataSays": f"Tick jumps range from {min(pos_diffs):g} to {max(pos_diffs):g}.",
                "gap": f"Equal visual steps pack {max(pos_diffs) / min(pos_diffs):.1f}x different jumps.",
            })

    return findings


def check_cherry_picked_dates(
    chart: dict[str, Any], df: pd.DataFrame | None, date_col: str | None, y_col: str | None
) -> dict[str, Any] | None:
    if df is None or not date_col or not y_col:
        return None

    work = df[[date_col, y_col]].dropna().copy()
    work["_dt"] = pd.to_datetime(work[date_col], errors="coerce")
    work["_val"] = pd.to_numeric(work[y_col], errors="coerce")
    work = work.dropna(subset=["_dt", "_val"]).sort_values("_dt")

    x_labels = chart.get("xLabels", [])
    if len(work) <= len(x_labels) or len(x_labels) < 2:
        return None

    chart_dts = pd.to_datetime(pd.Series(x_labels), errors="coerce").dropna()
    if len(chart_dts) < 2:
        return None

    in_window = work[(work["_dt"] >= chart_dts.min()) & (work["_dt"] <= chart_dts.max())]
    hidden = len(work) - len(in_window)
    if hidden <= 0 or len(in_window) < 2:
        return None

    c_start, c_end = float(in_window["_val"].iloc[0]), float(in_window["_val"].iloc[-1])
    f_start, f_end = float(work["_val"].iloc[0]), float(work["_val"].iloc[-1])
    chart_pct = ((c_end - c_start) / abs(c_start)) * 100.0 if c_start else 0.0
    full_pct = ((f_end - f_start) / abs(f_start)) * 100.0 if f_start else 0.0
    gap_pp = abs(chart_pct - full_pct)

    if (chart_pct * full_pct < 0) or gap_pp >= 15.0 or (hidden / len(work)) >= 0.25:
        return {
            "status": "misleading",
            "title": "Date range looks cherry-picked",
            "chartSuggests": f"Shown {len(in_window)} points changed {chart_pct:+.1f}%.",
            "dataSays": f"Full CSV ({len(work)} points) changed {full_pct:+.1f}%.",
            "gap": f"{hidden} of {len(work)} periods omitted ({gap_pp:.1f} percentage-point shift).",
        }

    return None


def main() -> None:
    st.set_page_config(page_title="Chart Truth Checker", layout="wide")
    st.title("Chart Truth Checker")

    img_file = st.file_uploader("Upload chart image", type=["png", "jpg", "jpeg", "webp"])
    csv_file = st.file_uploader("Upload source CSV (optional)", type=["csv"])
    claim = st.text_input("Claim made about this chart (optional)", placeholder="e.g., Sales doubled this year")

    df = pd.read_csv(csv_file) if csv_file else None
    date_col = None
    y_col = None
    if df is not None and len(df.columns) >= 2:
        col1, col2 = st.columns(2)
        with col1:
            date_col = st.selectbox("X / Date column", options=list(df.columns), index=0)
        with col2:
            numeric_cols = [c for c in df.columns if c != date_col]
            y_col = st.selectbox("Value column", options=numeric_cols, index=0)

    if st.button("Check Chart", type="primary") and img_file is not None:
        api_key = os.environ.get("GEMINI_API_KEY")
        if not api_key:
            st.error("Set GEMINI_API_KEY in your environment first.")
            return

        client = genai.Client(api_key=api_key)
        image_bytes = img_file.read()
        prompt = (
            "Read this chart image literally and return JSON with keys: "
            "readable (bool), chartType (bar|line|pie|unknown), title, xLabels (list), "
            "xOrderInverted (bool), yAxis ({readable, min, max, ticks, unit, isInverted}), "
            "series ([{name, values}]). Never compute ratios or totals."
        )
        resp = client.models.generate_content(
            model="gemini-4-hydrogen",
            contents=[
                types.Part.from_bytes(data=image_bytes, mime_type=img_file.type or "image/png"),
                prompt,
            ],
            config=types.GenerateContentConfig(response_mime_type="application/json"),
        )
        chart = json.loads(resp.text or "{}")

        if not chart.get("readable"):
            st.warning("I can't verify this chart because the axis ticks or values aren't clear enough.")
            return

        series_vals = [v for v in chart.get("series", [{}])[0].get("values", []) if isinstance(v, (int, float))]
        findings = []
        bar_check = check_bar_zero_baseline(chart, series_vals)
        if bar_check:
            findings.append(bar_check)
        findings.extend(check_axis_geometry(chart))
        date_check = check_cherry_picked_dates(chart, df, date_col, y_col)
        if date_check:
            findings.append(date_check)

        if claim:
            st.caption(f"Claim checked: {claim}")

        for item in findings:
            st.subheader(item["title"])
            st.write(f"**What the chart suggests:** {item['chartSuggests']}")
            st.write(f"**What the data actually says:** {item['dataSays']}")
            st.write(f"**How big the gap is:** {item['gap']}")

        left, right = st.columns(2)
        with left:
            st.markdown("**Original Chart**")
            st.image(image_bytes)
        with right:
            st.markdown("**Honest Redraw**")
            labels = chart.get("xLabels", [])
            if df is not None and date_col and y_col:
                labels = df[date_col].astype(str).tolist()
                series_vals = pd.to_numeric(df[y_col], errors="coerce").dropna().tolist()
            if labels and len(series_vals) == len(labels):
                fig, ax = plt.subplots()
                if chart.get("chartType") == "line":
                    ax.plot(labels, series_vals, marker="o")
                else:
                    ax.bar(labels, series_vals)
                    ax.set_ylim(bottom=0)
                ax.set_title(chart.get("title") or "Honest Scale")
                plt.xticks(rotation=25, ha="right")
                st.pyplot(fig)


if __name__ == "__main__":
    main()
`;
}
