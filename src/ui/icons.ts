const SVG_NS = 'http://www.w3.org/2000/svg';

export type IconName =
  | 'brand'
  | 'plus'
  | 'arrowLeft'
  | 'arrowRight'
  | 'moreVertical'
  | 'sun'
  | 'moon'
  | 'users'
  | 'sliders'
  | 'copy'
  | 'share'
  | 'check'
  | 'download'
  | 'receipt'
  | 'checkCircle'
  | 'close'
  | 'chevronRight'
  | 'cloud'
  | 'cloudOff'
  | 'logOut'
  | 'refresh'
  | 'user'
  | 'helpCircle'
  | 'link'
  | 'globe';

interface PathSpec {
  tag: 'path' | 'circle' | 'rect' | 'line' | 'polyline';
  attrs: Record<string, string>;
}

const ICON_SPECS: Record<IconName, { viewBox?: string; shapes: PathSpec[] }> = {
  brand: {
    viewBox: '0 0 24 24',
    shapes: [
      {
        tag: 'rect',
        attrs: { x: '3', y: '3', width: '18', height: '18', rx: '4' }
      },
      {
        tag: 'path',
        attrs: { d: 'M8.5 8.2L12 12.6L15.5 8.2' }
      },
      {
        tag: 'line',
        attrs: { x1: '12', y1: '12.6', x2: '12', y2: '17' }
      },
      {
        tag: 'line',
        attrs: { x1: '9.2', y1: '14.5', x2: '14.8', y2: '14.5' }
      }
    ]
  },
  plus: {
    shapes: [
      { tag: 'line', attrs: { x1: '12', y1: '5', x2: '12', y2: '19' } },
      { tag: 'line', attrs: { x1: '5', y1: '12', x2: '19', y2: '12' } }
    ]
  },
  arrowLeft: {
    shapes: [
      { tag: 'line', attrs: { x1: '19', y1: '12', x2: '5', y2: '12' } },
      { tag: 'polyline', attrs: { points: '11 6 5 12 11 18' } }
    ]
  },
  arrowRight: {
    shapes: [
      { tag: 'line', attrs: { x1: '5', y1: '12', x2: '19', y2: '12' } },
      { tag: 'polyline', attrs: { points: '13 6 19 12 13 18' } }
    ]
  },
  chevronRight: {
    shapes: [{ tag: 'polyline', attrs: { points: '9 6 15 12 9 18' } }]
  },
  moreVertical: {
    shapes: [
      { tag: 'circle', attrs: { cx: '12', cy: '5.5', r: '1.3', fill: 'currentColor', stroke: 'none' } },
      { tag: 'circle', attrs: { cx: '12', cy: '12', r: '1.3', fill: 'currentColor', stroke: 'none' } },
      { tag: 'circle', attrs: { cx: '12', cy: '18.5', r: '1.3', fill: 'currentColor', stroke: 'none' } }
    ]
  },
  sun: {
    shapes: [
      { tag: 'circle', attrs: { cx: '12', cy: '12', r: '4' } },
      { tag: 'line', attrs: { x1: '12', y1: '2.5', x2: '12', y2: '5' } },
      { tag: 'line', attrs: { x1: '12', y1: '19', x2: '12', y2: '21.5' } },
      { tag: 'line', attrs: { x1: '4.5', y1: '4.5', x2: '6.3', y2: '6.3' } },
      { tag: 'line', attrs: { x1: '17.7', y1: '17.7', x2: '19.5', y2: '19.5' } },
      { tag: 'line', attrs: { x1: '2.5', y1: '12', x2: '5', y2: '12' } },
      { tag: 'line', attrs: { x1: '19', y1: '12', x2: '21.5', y2: '12' } },
      { tag: 'line', attrs: { x1: '4.5', y1: '19.5', x2: '6.3', y2: '17.7' } },
      { tag: 'line', attrs: { x1: '17.7', y1: '6.3', x2: '19.5', y2: '4.5' } }
    ]
  },
  moon: {
    shapes: [
      {
        tag: 'path',
        attrs: { d: 'M20 14.5A8 8 0 0 1 9.5 4a8.2 8.2 0 1 0 10.5 10.5Z' }
      }
    ]
  },
  users: {
    shapes: [
      { tag: 'circle', attrs: { cx: '9', cy: '8', r: '3' } },
      { tag: 'path', attrs: { d: 'M3.5 19v-1a4.5 4.5 0 0 1 9 0v1' } },
      { tag: 'circle', attrs: { cx: '16.5', cy: '9', r: '2.4' } },
      { tag: 'path', attrs: { d: 'M15.5 14.2a4 4 0 0 1 5 3.8v1' } }
    ]
  },
  sliders: {
    shapes: [
      { tag: 'line', attrs: { x1: '4', y1: '7', x2: '20', y2: '7' } },
      { tag: 'line', attrs: { x1: '4', y1: '17', x2: '20', y2: '17' } },
      { tag: 'circle', attrs: { cx: '9', cy: '7', r: '2.2', fill: 'var(--wp-card-bg)' } },
      { tag: 'circle', attrs: { cx: '15', cy: '17', r: '2.2', fill: 'var(--wp-card-bg)' } }
    ]
  },
  copy: {
    shapes: [
      { tag: 'rect', attrs: { x: '9', y: '9', width: '11', height: '11', rx: '2' } },
      { tag: 'path', attrs: { d: 'M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1' } }
    ]
  },
  share: {
    shapes: [
      { tag: 'path', attrs: { d: 'M12 3v12' } },
      { tag: 'polyline', attrs: { points: '7.5 7.5 12 3 16.5 7.5' } },
      { tag: 'path', attrs: { d: 'M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5' } }
    ]
  },
  check: {
    shapes: [{ tag: 'polyline', attrs: { points: '5 12.5 9.8 17.2 19 8' } }]
  },
  download: {
    shapes: [
      { tag: 'path', attrs: { d: 'M12 3v12' } },
      { tag: 'polyline', attrs: { points: '7.5 10.5 12 15 16.5 10.5' } },
      { tag: 'path', attrs: { d: 'M5 18.5h14' } }
    ]
  },
  receipt: {
    shapes: [
      { tag: 'path', attrs: { d: 'M6 3h12v18l-3-2-3 2-3-2-3 2V3Z' } },
      { tag: 'line', attrs: { x1: '9.5', y1: '8.5', x2: '14.5', y2: '8.5' } },
      { tag: 'line', attrs: { x1: '9.5', y1: '12.5', x2: '14.5', y2: '12.5' } }
    ]
  },
  checkCircle: {
    shapes: [
      { tag: 'circle', attrs: { cx: '12', cy: '12', r: '9' } },
      { tag: 'polyline', attrs: { points: '8.5 12.3 11 14.8 15.8 9.8' } }
    ]
  },
  close: {
    shapes: [
      { tag: 'line', attrs: { x1: '6.5', y1: '6.5', x2: '17.5', y2: '17.5' } },
      { tag: 'line', attrs: { x1: '17.5', y1: '6.5', x2: '6.5', y2: '17.5' } }
    ]
  },
  cloud: {
    shapes: [
      {
        tag: 'path',
        attrs: {
          d: 'M17.5 19H7a4.5 4.5 0 0 1-.5-8.97A6 6 0 0 1 18.2 9.5a4 4 0 0 1-.7 9.5Z'
        }
      }
    ]
  },
  cloudOff: {
    shapes: [
      { tag: 'line', attrs: { x1: '3', y1: '3', x2: '21', y2: '21' } },
      {
        tag: 'path',
        attrs: {
          d: 'M18.6 18.6A3.9 3.9 0 0 1 17.5 19H7a4.5 4.5 0 0 1-.5-8.97c.2-.68.5-1.3.9-1.85'
        }
      },
      {
        tag: 'path',
        attrs: {
          d: 'M10.4 5.3A6 6 0 0 1 18.2 9.5a4 4 0 0 1 2.7 5.7'
        }
      }
    ]
  },
  logOut: {
    shapes: [
      { tag: 'path', attrs: { d: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4' } },
      { tag: 'polyline', attrs: { points: '16 17 21 12 16 7' } },
      { tag: 'line', attrs: { x1: '21', y1: '12', x2: '9', y2: '12' } }
    ]
  },
  refresh: {
    shapes: [
      { tag: 'path', attrs: { d: 'M20 11a8 8 0 0 0-14.5-4.6L4 8' } },
      { tag: 'polyline', attrs: { points: '4 4 4 8 8 8' } },
      { tag: 'path', attrs: { d: 'M4 13a8 8 0 0 0 14.5 4.6L20 16' } },
      { tag: 'polyline', attrs: { points: '20 20 20 16 16 16' } }
    ]
  },
  user: {
    shapes: [
      { tag: 'circle', attrs: { cx: '12', cy: '8.5', r: '3.5' } },
      { tag: 'path', attrs: { d: 'M5 19.5v-1a6 6 0 0 1 14 0v1' } }
    ]
  },
  helpCircle: {
    shapes: [
      { tag: 'circle', attrs: { cx: '12', cy: '12', r: '9' } },
      {
        tag: 'path',
        attrs: { d: 'M9.4 9.3a2.7 2.7 0 0 1 5.1 1c0 1.8-2.5 2.2-2.5 3.6' }
      },
      {
        tag: 'circle',
        attrs: { cx: '12', cy: '17.2', r: '0.9', fill: 'currentColor', stroke: 'none' }
      }
    ]
  },
  link: {
    shapes: [
      {
        tag: 'path',
        attrs: { d: 'M10 13a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L10.7 5.2' }
      },
      {
        tag: 'path',
        attrs: { d: 'M14 11a5 5 0 0 0-7.07 0l-2.12 2.12a5 5 0 0 0 7.07 7.07l1.4-1.4' }
      }
    ]
  },
  globe: {
    shapes: [
      { tag: 'circle', attrs: { cx: '12', cy: '12', r: '9' } },
      { tag: 'line', attrs: { x1: '3', y1: '12', x2: '21', y2: '12' } },
      {
        tag: 'path',
        attrs: {
          d: 'M12 3a14.5 14.5 0 0 1 3.6 9A14.5 14.5 0 0 1 12 21a14.5 14.5 0 0 1-3.6-9A14.5 14.5 0 0 1 12 3Z'
        }
      }
    ]
  }
};

export function createIcon(name: IconName, size = 18, className = ''): SVGSVGElement {
  const spec = ICON_SPECS[name];
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', spec.viewBox ?? '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  if (className) {
    svg.setAttribute('class', `icon ${className}`);
  } else {
    svg.setAttribute('class', 'icon');
  }

  for (const shape of spec.shapes) {
    const node = document.createElementNS(SVG_NS, shape.tag);
    for (const [k, v] of Object.entries(shape.attrs)) {
      node.setAttribute(k, v);
    }
    svg.appendChild(node);
  }

  return svg;
}
