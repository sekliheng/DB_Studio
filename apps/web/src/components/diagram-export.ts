import { getNodesBounds, getViewportForBounds, type Node } from '@xyflow/react';

export type DiagramFormat = 'png' | 'svg' | 'pdf';

const PADDING = 40;
const MAX_SIDE = 8000;

function save(url: string, name: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
}

/**
 * Renders every node of the flow inside `container` (not just the visible part) to an image
 * and downloads it. html-to-image and jsPDF load only when a diagram is exported.
 */
export async function exportDiagram(
  container: HTMLElement,
  nodes: Node[],
  format: DiagramFormat,
  baseName: string,
): Promise<void> {
  const viewport = container.querySelector<HTMLElement>('.react-flow__viewport');
  if (!viewport || !nodes.length) return;
  const bounds = getNodesBounds(nodes);
  const scale = Math.min(2, MAX_SIDE / Math.max(bounds.width, bounds.height, 1));
  const width = Math.ceil((bounds.width + PADDING * 2) * scale);
  const height = Math.ceil((bounds.height + PADDING * 2) * scale);
  const vp = getViewportForBounds(bounds, width, height, 0.05, 4, PADDING * scale);
  const background = getComputedStyle(container).backgroundColor || '#ffffff';
  const { toPng, toSvg } = await import('html-to-image');
  const options = {
    backgroundColor: background,
    width,
    height,
    style: {
      width: `${width}px`,
      height: `${height}px`,
      transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})`,
    },
  };
  if (format === 'svg') return save(await toSvg(viewport, options), `${baseName}.svg`);
  const png = await toPng(viewport, options);
  if (format === 'png') return save(png, `${baseName}.png`);
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({
    orientation: width >= height ? 'landscape' : 'portrait',
    unit: 'px',
    format: [width, height],
    hotfixes: ['px_scaling'],
  });
  pdf.addImage(png, 'PNG', 0, 0, width, height);
  pdf.save(`${baseName}.pdf`);
}
