#!/usr/bin/env python3
"""
九州におけるアケルナル（エリダヌス座α星）の「地形遮蔽込み」南中仰角ヒートマップ生成スクリプト

国土地理院 DEM（Zoom 9 / 約250m格子、南方200kmまで地球曲率・地上屈折考慮の視線追跡）から
事前計算した地形遮蔽データ（kyushu_terrain_main_dem.png / kyushu_terrain_all_dem.png）を読み込み、
地形（山岳・水平線俯角）に対する見通し純仰角ヒートマップをPNG出力します。

使い方:
    pip install numpy matplotlib pillow
    python achernar_kyushu_heatmap.py --year 2026 --view south --mode apparent --scope both

引数:
    --view: south（真南・地形遮蔽込）, arc（南中前後±8°谷間透過）,
            skyline（真南の地形遮蔽角マップ）, flat（地形無視・海面基準）
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np
from matplotlib.colors import LinearSegmentedColormap, TwoSlopeNorm
from PIL import Image


plt.rcParams["font.sans-serif"] = [
    "Yu Gothic",
    "Meiryo",
    "Hiragino Sans",
    "IPAexGothic",
    "Noto Sans CJK JP",
    "DejaVu Sans",
]
plt.rcParams["axes.unicode_minus"] = False


GRID_META = {
    "main": {
        "bounds": (128.45, 132.35, 30.05, 34.85),
        "dem_png": "kyushu_terrain_main_dem.png",
        "vmax": 4.2,
        "figsize": (8.6, 9.4),
    },
    "all": {
        "bounds": (128.00, 132.45, 26.85, 34.95),
        "dem_png": "kyushu_terrain_all_dem.png",
        "vmax": 6.5,
        "figsize": (8.2, 10.6),
    },
}

SPOTS = [
    ("福岡市街", 33.590, 130.402, "both", (-42, -6)),
    ("脊振山", 33.436, 130.369, "main", (-36, 6)),
    ("九重山", 33.083, 131.241, "both", (6, -4)),
    ("阿蘇山", 32.884, 131.104, "main", (6, 4)),
    ("熊本市街", 32.803, 130.708, "main", (-42, -2)),
    ("雲仙普賢岳", 32.761, 130.299, "both", (-52, 4)),
    ("人吉盆地", 32.210, 130.760, "main", (-42, 2)),
    ("霧島連山", 31.934, 130.861, "both", (-46, -5)),
    ("宮崎市街", 31.911, 131.424, "both", (6, 2)),
    ("鹿児島市街", 31.596, 130.557, "both", (-52, 3)),
    ("開聞岳", 31.180, 130.528, "main", (-36, 5)),
    ("佐多岬", 30.995, 130.661, "both", (6, 3)),
    ("種子島", 30.375, 130.958, "main", (6, 2)),
    ("屋久島", 30.336, 130.504, "both", (-36, 3)),
    ("奄美・名瀬", 28.377, 129.494, "all", (6, 2)),
    ("与論島", 27.043, 128.422, "all", (6, 2)),
]


def achernar_coords(year: float) -> tuple[float, float]:
    """IAU 1976 歳差・固有運動を適用した指定年のアケルナル赤経・赤緯（度）。"""
    deg = math.pi / 180.0
    dt = year - 2000.0
    t_cent = dt / 100.0

    ra2000 = (1.0 + 37.0 / 60.0 + 42.84548 / 3600.0) * 15.0 * deg
    dec2000 = -(57.0 + 14.0 / 60.0 + 12.3101 / 3600.0) * deg
    pm_ra_cos_dec = 0.08700 / 3600.0 * deg
    pm_dec = -0.03824 / 3600.0 * deg

    ra0 = ra2000 + (pm_ra_cos_dec / math.cos(dec2000)) * dt
    dec0 = dec2000 + pm_dec * dt

    zeta = (2306.2181 * t_cent + 0.30188 * t_cent**2 + 0.017998 * t_cent**3) / 3600.0 * deg
    z = (2306.2181 * t_cent + 1.09468 * t_cent**2 + 0.018203 * t_cent**3) / 3600.0 * deg
    theta = (2004.3109 * t_cent - 0.42665 * t_cent**2 - 0.041833 * t_cent**3) / 3600.0 * deg

    a = math.cos(dec0) * math.sin(ra0 + zeta)
    b = math.cos(theta) * math.cos(dec0) * math.cos(ra0 + zeta) - math.sin(theta) * math.sin(dec0)
    c = math.sin(theta) * math.cos(dec0) * math.cos(ra0 + zeta) + math.cos(theta) * math.sin(dec0)

    ra = math.atan2(a, b) + z
    if ra < 0:
        ra += 2.0 * math.pi
    dec = math.asin(max(-1.0, min(1.0, c)))
    return math.degrees(ra), math.degrees(dec)


def refraction_deg(h_geom: np.ndarray, elev_m: np.ndarray | float = 0.0) -> np.ndarray:
    """Saemundsson の式（標高による気圧補正付き）による大気差（度）。"""
    p_ratio = np.maximum(0.1, 1.0 - 2.25577e-5 * np.maximum(0.0, elev_m)) ** 5.25588
    h_clamped = np.maximum(-1.2, h_geom)
    arg = np.deg2rad(h_clamped + 10.3 / (h_clamped + 5.11))
    r_arcmin = (1.02 / np.tan(arg)) * p_ratio
    return np.maximum(0.0, r_arcmin / 60.0)


def make_net_cmap() -> LinearSegmentedColormap:
    """0°を境界に青（遮蔽/不可）→黄橙赤（可視）へ変化するカラーマップ。"""
    return LinearSegmentedColormap.from_list(
        "achernar_terrain_net",
        [
            (0.00, "#0f1830"),
            (0.28, "#1f3862"),
            (0.495, "#4a729e"),
            (0.505, "#fef08a"),
            (0.64, "#fbbf24"),
            (0.78, "#f97316"),
            (0.91, "#dc2626"),
            (1.00, "#881337"),
        ],
    )


def make_skyline_cmap() -> LinearSegmentedColormap:
    """真南スカイライン遮蔽角（負: 俯角有利 / 正: 山地遮蔽）用カラーマップ。"""
    return LinearSegmentedColormap.from_list(
        "achernar_skyline",
        [
            (0.00, "#065f46"),
            (0.15, "#10b981"),
            (0.25, "#e2e8f0"),
            (0.45, "#fdba74"),
            (0.70, "#ef4444"),
            (1.00, "#581c87"),
        ],
    )


def load_rings(geojson_path: Path) -> list[np.ndarray]:
    data = json.loads(geojson_path.read_text(encoding="utf-8"))
    rings: list[np.ndarray] = []
    for feat in data["features"]:
        geom = feat["geometry"]
        polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
        for poly in polys:
            outer = np.asarray(poly[0], dtype=float)
            if len(outer) >= 4:
                rings.append(outer)
    return rings


def render_terrain_heatmap(
    geojson_path: Path,
    out_path: Path,
    year: float = 2026.0,
    view: str = "south",
    mode: str = "apparent",
    scope: str = "main",
) -> None:
    meta = GRID_META[scope]
    lon_min, lon_max, lat_min, lat_max = meta["bounds"]
    dem_arr = np.asarray(Image.open(meta["dem_png"]).convert("RGB"), dtype=np.float32)
    gh, gw, _ = dem_arr.shape

    land_mask = dem_arr[:, :, 0] > 0
    elev_m = np.where(land_mask, (dem_arr[:, :, 0] - 1.0) * 8.0, 0.0)
    sky_south = dem_arr[:, :, 1] * 0.04 - 1.60
    sky_arc = dem_arr[:, :, 2] * 0.04 - 1.60

    # 画像の y=0 は北端 (lat_max)
    lats_1d = lat_max - (np.arange(gh) + 0.5) / gh * (lat_max - lat_min)
    lat_grid = np.repeat(lats_1d[:, None], gw, axis=1)

    _, dec_deg = achernar_coords(year)
    geom_grid = 90.0 - lat_grid + dec_deg
    star_grid = geom_grid + refraction_deg(geom_grid, elev_m) if mode == "apparent" else geom_grid

    if view == "south":
        val_grid = star_grid - sky_south
        cmap = make_net_cmap()
        norm = TwoSlopeNorm(vmin=-5.0, vcenter=0.0, vmax=meta["vmax"])
        cbar_label = "真南 地形上 見通し純仰角 (°)"
        view_title = "地形遮蔽込み（真南・南中時）"
    elif view == "arc":
        val_grid = star_grid - sky_arc
        cmap = make_net_cmap()
        norm = TwoSlopeNorm(vmin=-5.0, vcenter=0.0, vmax=meta["vmax"])
        cbar_label = "南中前後(±8°) 最大見通し仰角 (°)"
        view_title = "地形遮蔽込み（±8°谷間透過）"
    elif view == "skyline":
        val_grid = sky_south
        cmap = make_skyline_cmap()
        norm = TwoSlopeNorm(vmin=-1.5, vcenter=0.0, vmax=6.0)
        cbar_label = "真南の地形遮蔽角 / スカイライン (°)"
        view_title = "真南 地形遮蔽角マップ"
    else:
        val_grid = geom_grid + refraction_deg(geom_grid, 0.0) if mode == "apparent" else geom_grid
        cmap = make_net_cmap()
        norm = TwoSlopeNorm(vmin=-5.0, vcenter=0.0, vmax=meta["vmax"])
        cbar_label = "海面基準 理論南中仰角 (°)"
        view_title = "地形無視（海面基準・比較用）"

    vis_ratio = float(np.mean((star_grid - (sky_arc if view == "arc" else sky_south))[land_mask] > 0) * 100.0)
    masked_val = np.ma.masked_where(~land_mask, val_grid)

    fig, ax = plt.subplots(figsize=meta["figsize"], dpi=180, facecolor="#080f1d")
    ax.set_facecolor("#080f1d")

    im = ax.imshow(
        masked_val,
        origin="upper",
        extent=[lon_min, lon_max, lat_min, lat_max],
        cmap=cmap,
        norm=norm,
        aspect="auto",
        interpolation="bilinear",
        zorder=2,
    )

    # 海岸線・県境
    for ring in load_rings(geojson_path):
        ax.plot(ring[:, 0], ring[:, 1], color=(1, 1, 1, 0.45), linewidth=0.65, zorder=3)

    # 海面基準 0° 参考線
    if view != "skyline":
        lo, hi = 25.0, 38.0
        for _ in range(30):
            mid = 0.5 * (lo + hi)
            g = 90.0 - mid + dec_deg
            a = g + float(refraction_deg(np.array([g]), 0.0)[0]) if mode == "apparent" else g
            if a >= 0:
                lo = mid
            else:
                hi = mid
        lat0 = 0.5 * (lo + hi)
        if lat_min <= lat0 <= lat_max:
            ax.axhline(lat0, color="#38bdf8", linestyle="--", linewidth=1.4, alpha=0.88, zorder=4)
            ax.text(
                lon_max - 0.06,
                lat0 + 0.04,
                f"海面基準 0° ({lat0:.2f}°N)",
                ha="right",
                va="bottom",
                fontsize=8,
                fontweight="bold",
                color="#ffffff",
                bbox=dict(boxstyle="round,pad=0.2", facecolor="#0284c7", edgecolor="none", alpha=0.88),
                zorder=5,
            )

    # 主要地点マーカー
    for name, lat_s, lon_s, sp_scope, (dx, dy) in SPOTS:
        if scope == "main" and sp_scope == "all":
            continue
        if scope == "all" and sp_scope == "main":
            continue
        px = min(gw - 1, max(0, int((lon_s - lon_min) / (lon_max - lon_min) * gw)))
        py = min(gh - 1, max(0, int((lat_max - lat_s) / (lat_max - lat_min) * gh)))
        v = float(val_grid[py, px])
        ax.scatter([lon_s], [lat_s], s=22, facecolor="#ffffff", edgecolor="#0f172a", linewidth=1.0, zorder=6)
        ax.annotate(
            f"{name} ({v:+.1f}°)",
            xy=(lon_s, lat_s),
            xytext=(dx, dy),
            textcoords="offset points",
            fontsize=7.5,
            color="#f8fafc",
            fontweight="bold",
            bbox=dict(boxstyle="round,pad=0.16", facecolor="#0f172a", edgecolor="none", alpha=0.72),
            zorder=7,
        )

    mid_lat = 0.5 * (lat_min + lat_max)
    ax.set_aspect(1.0 / math.cos(math.radians(mid_lat)))
    ax.set_xlim(lon_min, lon_max)
    ax.set_ylim(lat_min, lat_max)
    ax.grid(color=(1, 1, 1, 0.10), linestyle="-", linewidth=0.5)
    ax.tick_params(colors="#cbd5e1", labelsize=9)
    ax.set_xlabel("東経 (°E)", color="#e2e8f0", fontsize=10)
    ax.set_ylabel("北緯 (°N)", color="#e2e8f0", fontsize=10)
    ax.set_title(
        f"九州 アケルナル 仰角ヒートマップ — {view_title}（{int(year)}年 / 可視面積率 {vis_ratio:.1f}%）",
        color="#f8fafc",
        fontsize=11.5,
        fontweight="bold",
        pad=14,
    )

    cbar = fig.colorbar(im, ax=ax, fraction=0.04, pad=0.03)
    cbar.set_label(cbar_label, color="#e2e8f0", fontsize=10)
    cbar.ax.yaxis.set_tick_params(color="#cbd5e1", labelcolor="#cbd5e1", labelsize=9)
    cbar.ax.axhline(0.0, color="#38bdf8", linewidth=1.8)

    fig.tight_layout()
    fig.savefig(out_path, dpi=180, facecolor=fig.get_facecolor())
    plt.close(fig)
    print(f"Saved: {out_path} (visible land area: {vis_ratio:.1f}%)")


def main() -> None:
    parser = argparse.ArgumentParser(description="九州のアケルナル地形遮蔽込み仰角ヒートマップを生成します。")
    parser.add_argument("--geojson", type=Path, default=Path("kyushu.geojson"), help="九州GeoJSON")
    parser.add_argument("--year", type=float, default=2026.0, help="観測年（デフォルト: 2026）")
    parser.add_argument("--view", choices=["south", "arc", "skyline", "flat"], default="south", help="表示モード")
    parser.add_argument("--mode", choices=["apparent", "geometric"], default="apparent", help="大気差の有無")
    parser.add_argument("--scope", choices=["main", "all", "both"], default="both", help="描画範囲")
    args = parser.parse_args()

    scopes = ["main", "all"] if args.scope == "both" else [args.scope]
    for sc in scopes:
        out = Path(f"kyushu_achernar_terrain_{args.view}_{sc}.png")
        render_terrain_heatmap(args.geojson, out, year=args.year, view=args.view, mode=args.mode, scope=sc)


if __name__ == "__main__":
    main()
