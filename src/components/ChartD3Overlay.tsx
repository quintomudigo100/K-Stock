import { useEffect, useRef } from 'react';
import * as d3 from 'd3';
import type { LiquidityHeatmapBand } from '../engines/orderbookSync';

interface ChartD3OverlayProps {
  heatmapBands: LiquidityHeatmapBand[];
  minPrice: number;
  maxPrice: number;
  buyPressurePct: number;
  sellPressurePct: number;
  dominance: 'buyer' | 'seller' | 'balanced';
}

export function ChartD3Overlay({
  heatmapBands,
  minPrice,
  maxPrice,
  buyPressurePct,
  sellPressurePct,
  dominance,
}: ChartD3OverlayProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const svg = d3.select(svgEl);
    const width = svgEl.clientWidth || 640;
    const height = svgEl.clientHeight || 380;

    svg.selectAll('*').remove();

    const safeMin = Math.min(minPrice, maxPrice * 0.96);
    const safeMax = Math.max(maxPrice, safeMin + 0.5);

    const yScale = d3
      .scaleLinear()
      .domain([safeMin, safeMax])
      .range([height - 32, 20])
      .clamp(true);

    const widthScale = d3.scaleLinear().domain([0, 1]).range([4, 68]);

    // D3 Liquidity Depth Heatmap Bands along right edge (behind price axis)
    const heatGroup = svg.append('g').attr('class', 'kstock-d3-heatmap');

    heatGroup
      .selectAll('rect')
      .data(heatmapBands)
      .enter()
      .append('rect')
      .attr('x', (d) => width - 74 - widthScale(d.intensity))
      .attr('y', (d) => yScale(d.price) - 4)
      .attr('width', (d) => widthScale(d.intensity))
      .attr('height', 7)
      .attr('rx', 1.5)
      .attr('fill', (d) =>
        d.side === 'bid' ? 'rgba(16, 185, 129, 0.22)' : 'rgba(244, 63, 94, 0.22)',
      )
      .attr('stroke', (d) =>
        d.side === 'bid' ? 'rgba(16, 185, 129, 0.45)' : 'rgba(244, 63, 94, 0.45)',
      )
      .attr('stroke-width', 0.6);

    // D3 Horizontal Market Pressure Gauge at top-left
    const gaugeWidth = 136;
    const gaugeX = 12;
    const gaugeY = 10;
    const buyW = (Math.max(5, Math.min(95, buyPressurePct)) / 100) * gaugeWidth;

    const gaugeGroup = svg.append('g').attr('class', 'kstock-d3-pressure');

    gaugeGroup
      .append('rect')
      .attr('x', gaugeX)
      .attr('y', gaugeY)
      .attr('width', gaugeWidth)
      .attr('height', 5)
      .attr('rx', 2)
      .attr('fill', 'rgba(244, 63, 94, 0.45)');

    gaugeGroup
      .append('rect')
      .attr('x', gaugeX)
      .attr('y', gaugeY)
      .attr('width', buyW)
      .attr('height', 5)
      .attr('rx', 2)
      .attr('fill', 'rgba(16, 185, 129, 0.85)');

    gaugeGroup
      .append('text')
      .attr('x', gaugeX)
      .attr('y', gaugeY + 17)
      .attr('fill', dominance === 'buyer' ? '#34D399' : dominance === 'seller' ? '#FB7185' : '#94A3B8')
      .attr('font-size', 10)
      .attr('font-family', 'JetBrains Mono, monospace')
      .text(
        dominance === 'buyer'
          ? `BUY PRESSURE ${buyPressurePct.toFixed(0)}%`
          : dominance === 'seller'
            ? `SELL PRESSURE ${sellPressurePct.toFixed(0)}%`
            : `BALANCED ${buyPressurePct.toFixed(0)}/${sellPressurePct.toFixed(0)}`,
      );
  }, [heatmapBands, minPrice, maxPrice, buyPressurePct, sellPressurePct, dominance]);

  return (
    <svg
      ref={svgRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 w-full h-full z-10"
    />
  );
}
