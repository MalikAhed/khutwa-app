import { mountAdminGlassCanvas } from './admin-glass-canvas.js';

const studentCards = '#students .student';
const surfaces = `.sidebar, .student-panel, .teacher-panel, .teacher-facts:not(.teacher-detail-facts) > div, ${studentCards}`;
const svgNamespace = 'http://www.w3.org/2000/svg';

// Directional refraction and tangential compression from liquid_glass_v2.html.
// Each successive sample is one design pixel farther inside the rounded edge.
const profiles = [
  { // top
    refraction: [
      0, 45, 86.69, 125, 166.47, 190, 186.46, 178.48, 170, 162.43, 154.24, 145,
      133.78, 120.83, 107.46, 95, 83.33, 71.87, 61.22, 52, 43.83, 36.26, 29.81, 25,
      21.41, 18.29, 15.67, 13.56, 12, 10.84, 9.89, 9.09, 8.38, 7.71, 7, 6.26,
      5.52, 4.81, 4.14, 3.53, 3, 2.5, 1.98, 1.48, 1.01, 0.61, 0.29, 0.08,
    ],
    compression: [
      0, 0.1, 0.2311, 0.35, 0.4306, 0.48, 0.5007, 0.5148, 0.52, 0.5025, 0.4628, 0.42,
      0.3765, 0.3271, 0.2791, 0.24, 0.209, 0.1811, 0.1576, 0.14, 0.1274, 0.1173, 0.1086, 0.1,
      0.0909, 0.0818, 0.0732, 0.0658, 0.06, 0.0557, 0.0521, 0.0489, 0.046, 0.0431, 0.04, 0.0365,
      0.0329, 0.0293, 0.0259, 0.0227, 0.02, 0.0176, 0.0152, 0.013, 0.0109, 0.009, 0.0073, 0.006,
      0.005, 0.0042, 0.0034, 0.0027, 0.0021, 0.0015, 0.001, 0.0006, 0.0003, 0.0001,
    ],
  },
  { // bottom
    refraction: [
      0, 45, 106.24, 160, 193.71, 210, 203.1, 187.76, 172, 157.88, 143.3, 130,
      118.15, 106.97, 96.81, 88, 80.48, 73.81, 67.74, 62, 56.34, 50.9, 46.01, 42,
      38.81, 36.07, 33.62, 31.32, 29, 26.53, 23.98, 21.49, 19.22, 17.34, 16, 15.1,
      14.39, 13.8, 13.25, 12.68, 12, 11.21, 10.35, 9.45, 8.53, 7.6, 6.69, 5.82,
      5, 4.17, 3.27, 2.34, 1.41, 0.52, -0.29, -0.98, -1.52, -1.87, -2, -1.96,
      -1.85, -1.69, -1.48, -1.25, -1, -0.75, -0.52, -0.31, -0.15, -0.04,
    ],
    compression: [
      0, 0.1, 0.2056, 0.28, 0.3041, 0.32, 0.3376, 0.3532, 0.36, 0.3571, 0.3497, 0.34,
      0.3235, 0.298, 0.2684, 0.24, 0.2103, 0.1778, 0.1489, 0.13, 0.1197, 0.1117, 0.1054, 0.1,
      0.0953, 0.0913, 0.0877, 0.0841, 0.08, 0.0753, 0.0701, 0.0647, 0.0594, 0.0544, 0.05, 0.0461,
      0.0423, 0.0388, 0.0356, 0.0326, 0.03, 0.0277, 0.0256, 0.0236, 0.0217, 0.02, 0.0183, 0.0167,
      0.015, 0.0132, 0.0113, 0.0093, 0.0073, 0.0054, 0.0037, 0.0022, 0.001, 0.0003,
    ],
  },
  { // left
    refraction: [
      0, 65, 126.51, 180, 228.85, 255, 255, 255, 255, 251.31, 243.17, 235,
      228.34, 221.7, 214.96, 208, 200.89, 193.64, 186.07, 178, 168.79, 158.66, 148.7, 140,
      132.57, 125.68, 119.31, 113.42, 108, 103.07, 98.56, 94.35, 90.28, 86.21, 82, 77.58,
      73.07, 68.55, 64.14, 59.92, 56, 52.28, 48.61, 45.04, 41.6, 38.34, 35.29, 32.5,
      30, 27.7, 25.47, 23.35, 21.32, 19.41, 17.63, 15.99, 14.5, 13.16, 12, 10.95,
      9.93, 8.97, 8.05, 7.18, 6.38, 5.63, 4.95, 4.35, 3.82, 3.37, 3, 2.68,
      2.37, 2.07, 1.78, 1.51, 1.25, 1.01, 0.79, 0.59, 0.42, 0.27, 0.16, 0.07,
      0.02,
    ],
    compression: [
      0, 0.12, 0.1927, 0.25, 0.3077, 0.35, 0.3745, 0.3928, 0.4, 0.3985, 0.3948, 0.39,
      0.3823, 0.3709, 0.3591, 0.35, 0.3445, 0.3402, 0.3359, 0.33, 0.3208, 0.3084, 0.2943, 0.28,
      0.2649, 0.2483, 0.2312, 0.2148, 0.2, 0.1866, 0.1736, 0.1612, 0.1497, 0.1392, 0.13, 0.1219,
      0.1146, 0.108, 0.1017, 0.0958, 0.09, 0.0843, 0.0787, 0.0733, 0.068, 0.0631, 0.0584, 0.054,
      0.05, 0.0463, 0.0427, 0.0393, 0.0361, 0.033, 0.03, 0.0273, 0.0247, 0.0223, 0.02, 0.0178,
      0.0155, 0.0132, 0.011, 0.0088, 0.0068, 0.0049, 0.0033, 0.0019, 0.0009, 0.0002,
    ],
  },
  { // right
    refraction: [
      0, 0, 0.6, 2, 5.72, 10, 12, 13.51, 16, 24.74, 39.83, 55,
      68.04, 81.08, 94.33, 108, 125.07, 144.48, 160.4, 167, 163.84, 156.24, 147.02, 139,
      132.61, 126.4, 120.39, 114.58, 109, 103.6, 98.34, 93.23, 88.3, 83.55, 79, 74.58,
      70.25, 66.07, 62.09, 58.38, 55, 51.87, 48.87, 46.01, 43.3, 40.74, 38.34, 36.09,
      34, 32.04, 30.18, 28.41, 26.73, 25.12, 23.58, 22.1, 20.69, 19.32, 18, 16.69,
      15.35, 14.02, 12.71, 11.43, 10.21, 9.06, 7.99, 7.04, 6.21, 5.52, 5, 4.57,
      4.17, 3.79, 3.44, 3.11, 2.8, 2.51, 2.25, 2.01, 1.79, 1.59, 1.41, 1.25,
      1.12, 1, 0.89, 0.79, 0.69, 0.6, 0.5, 0.42, 0.34, 0.26, 0.2, 0.14,
      0.09, 0.05, 0.02, 0.01,
    ],
    compression: [
      0, 0.05, 0.05, 0.05, 0.04, 0.03, 0.0325, 0.0395, 0.05, 0.0928, 0.1699, 0.24,
      0.298, 0.3565, 0.4018, 0.42, 0.42, 0.42, 0.42, 0.42, 0.412, 0.3928, 0.3697, 0.35,
      0.3346, 0.3197, 0.3056, 0.2923, 0.28, 0.2685, 0.2576, 0.2472, 0.2375, 0.2284, 0.22, 0.2125,
      0.2057, 0.1993, 0.1931, 0.1867, 0.18, 0.1729, 0.1656, 0.1582, 0.1507, 0.1431, 0.1354, 0.1277,
      0.12, 0.1119, 0.1033, 0.0944, 0.0853, 0.0763, 0.0676, 0.0594, 0.052, 0.0454, 0.04, 0.0352,
      0.0304, 0.0257, 0.0212, 0.0169, 0.0128, 0.0093, 0.0061, 0.0036, 0.0016, 0.0004,
    ],
  },
];

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const bell = value => Math.exp(-(value * value));

function sampleCurve(curve, depth) {
  const index = Math.floor(depth);
  const start = curve[index] ?? 0;
  return start + ((curve[index + 1] ?? 0) - start) * (depth - index);
}

function drawOpticsMaps(canvas, context, width, height, radius) {
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  radius = Math.min(radius, halfWidth, halfHeight);

  // Fit the demo's 848 × 528 rounded lens to each surface's own proportions.
  const fit = Math.min(width / 848, height / 528);
  const resolution = fit < .35 ? 1 : .5;
  const scale = 600 * fit;
  canvas.width = Math.ceil(width * resolution);
  canvas.height = Math.ceil(height * resolution);
  const maps = Array.from({length:4}, () => context.createImageData(canvas.width, canvas.height));
  const [red, green, blue, light] = maps.map(map => map.data);
  const wavelengths = [red, green, blue];

  for (let row = 0; row < canvas.height; row++) {
    const y = (row + .5) * height / canvas.height - halfHeight;
    const edgeY = Math.abs(y) - (halfHeight - radius);
    for (let column = 0; column < canvas.width; column++) {
      const x = (column + .5) * width / canvas.width - halfWidth;
      const pixel = (row * canvas.width + column) * 4;
      const edgeX = Math.abs(x) - (halfWidth - radius);
      const cornerX = Math.max(0, edgeX);
      const cornerY = Math.max(0, edgeY);
      const corner = Math.hypot(cornerX, cornerY);
      const distance = corner + Math.min(0, Math.max(edgeX, edgeY)) - radius;
      const depth = Math.max(0, -distance) / fit;
      const normalX = Math.sign(x) * (corner ? cornerX / corner : Number(edgeX > edgeY));
      const normalY = Math.sign(y) * (corner ? cornerY / corner : Number(edgeX <= edgeY));

      let amount = 0;
      let compression = 0;
      if (distance <= 0 && depth < 100) {
        const vertical = profiles[normalY < 0 ? 0 : 1];
        const horizontal = profiles[normalX < 0 ? 2 : 3];
        const verticalWeight = normalY * normalY;
        const horizontalWeight = normalX * normalX;
        amount = verticalWeight * sampleCurve(vertical.refraction, depth)
          + horizontalWeight * sampleCurve(horizontal.refraction, depth);
        compression = verticalWeight * sampleCurve(vertical.compression, depth)
          + horizontalWeight * sampleCurve(horizontal.compression, depth);
      }

      const tangent = -normalY * (x / halfWidth) * 424 + normalX * (y / halfHeight) * 264;
      const pullX = (-normalX * amount + normalY * tangent * compression)
        * (1 - .92 * Math.sqrt(Math.abs(normalY)) * clamp(normalX * 3, 0, 1));
      const pullY = -normalY * amount - normalX * tangent * compression;
      const dispersion = .18 + clamp(amount / 160, 0, 1) * 2.5;
      const incidence = clamp(-.515 * normalX - .857 * normalY, 0, 1);
      const edge = bell((depth - .35) / .75) * (.65 - .40 * incidence);
      const coverage = clamp(.5 - distance, 0, 1);

      for (let channel = 0; channel < wavelengths.length; channel++) {
        const map = wavelengths[channel];
        const spread = (channel - 1) * dispersion;
        const dx = (pullX + normalX * spread) * fit * coverage * (1 - edge);
        const dy = (pullY + normalY * spread) * fit * coverage * (1 - edge);
        map[pixel] = (.5 + clamp(dx, -halfWidth - x, halfWidth - x) / scale) * 255;
        map[pixel + 1] = (.5 + clamp(dy, -halfHeight - y, halfHeight - y) / scale) * 255;
        map[pixel + 3] = 255;
      }

      if (!coverage) continue;
      const tint = clamp(.04 - .065 * x / halfWidth - .012 * y / halfHeight, 0, .12);
      const rim = bell((depth - 1.6) / 1.25) * (.12 + .65 * incidence);
      const dark = bell((depth - 3.5) / 1.4) * (.015 + .035 * (1 - incidence));
      const highlight = bell((depth - 26) / 4.5) * Math.max(0, -normalY) ** 20 * .16;

      // Fold the v2 tint, dark rim and reflection into one RGBA overlay.
      const transmission = (1 - tint) * (1 - dark) * (1 - rim) * (1 - highlight);
      const reflection = (tint * (1 - dark) * (1 - rim) + rim) * (1 - highlight) + highlight;
      const intensity = reflection / Math.max(Number.EPSILON, 1 - transmission) * 255;
      light[pixel] = light[pixel + 1] = light[pixel + 2] = intensity;
      light[pixel + 3] = (1 - transmission) * coverage * (1 - edge) * 255;
    }
  }

  return {
    scale,
    images: maps.map(map => {
      context.putImageData(map, 0, 0);
      return canvas.toDataURL('image/png');
    }),
  };
}

function createFilter(id, {scale, images}, width, height) {
  const filter = document.createElementNS(svgNamespace, 'filter');
  filter.id = id;
  filter.setAttribute('x', '0');
  filter.setAttribute('y', '0');
  filter.setAttribute('width', '100%');
  filter.setAttribute('height', '100%');
  filter.setAttribute('color-interpolation-filters', 'sRGB');

  function image(href, result) {
    return `<feImage href="${href}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="none" result="${result}"/>`;
  }

  // Sample the live backdrop at the v2 offsets for each wavelength.
  const channels = ['red', 'green', 'blue'];
  filter.innerHTML = channels.map((channel, index) => {
    const matrix = ['0 0 0 0 0', '0 0 0 0 0', '0 0 0 0 0'];
    matrix[index] = ['1 0 0 0 0', '0 1 0 0 0', '0 0 1 0 0'][index];
    return image(images[index], `${channel}-map`) + `
      <feDisplacementMap in="SourceGraphic" in2="${channel}-map" scale="${scale}" xChannelSelector="R" yChannelSelector="G" result="${channel}-sample"/>
      <feColorMatrix in="${channel}-sample" type="matrix" values="${matrix.join(' ')} 0 0 0 1 0" result="${channel}"/>`;
  }).join('') + `
    <feBlend in="red" in2="green" mode="screen" result="red-green"/>
    <feBlend in="red-green" in2="blue" mode="screen" result="refraction"/>
    ${image(images[3], 'reflection')}
    <feComposite in="reflection" in2="refraction" operator="over"/>`;
  return filter;
}

export function mountAdminLiquidGlass() {
  if (!mountAdminGlassCanvas({surfaces, profiles, fallback: mountSvgGlass})) mountSvgGlass();
}

function mountSvgGlass() {
  if (!CSS.supports('backdrop-filter', 'url(#glass)')) return;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) return;

  const registry = document.createElementNS(svgNamespace, 'svg');
  registry.setAttribute('class', 'admin-glass-filters');
  registry.setAttribute('width', '0');
  registry.setAttribute('height', '0');
  registry.setAttribute('aria-hidden', 'true');
  document.body.prepend(registry);

  const reduced = matchMedia('(prefers-reduced-transparency: reduce), (forced-colors: active)');
  const observed = new Map();
  const filters = new Map();
  const studentTable = document.querySelector('#students-panel');
  const tableGlass = document.createElement('div');
  tableGlass.className = 'student-table-glass';
  tableGlass.setAttribute('aria-hidden', 'true');
  studentTable?.prepend(tableGlass);
  let nextId = 0;

  function release(element, surface) {
    const optics = surface.optics;
    if (!optics) return;
    optics.references--;
    if (optics.references === 0) {
      optics.filter.remove();
      filters.delete(optics.size);
    }
    surface.optics = null;
    element.style.removeProperty('--glass-filter');
    if (element === studentTable) element.style.removeProperty('--table-glass-height');
  }

  function update(element) {
    const surface = observed.get(element);
    if (!surface?.nearViewport) return;
    let {width, height} = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const isTable = element === studentTable;
    if (isTable) {
      // Match the sticky backdrop layer so a long table never needs a full-height texture.
      const overhang = parseFloat(style.getPropertyValue('--table-glass-overhang'));
      const bounds = tableGlass.getBoundingClientRect();
      width = bounds.width;
      height = Math.min(bounds.height, window.innerHeight + 2 * overhang);
    }
    // Long directories can extend far past the GPU's texture limits.
    const radius = parseFloat(style.borderTopLeftRadius);
    const size = !reduced.matches && width && height && width * height <= 4_000_000 ? `${width}:${height}:${radius}` : '';
    if (size === (surface.optics?.size ?? '')) return;
    release(element, surface);
    if (!size) return;

    // Equal-sized cards share their optics maps. Each still samples its own backdrop.
    let optics = filters.get(size);
    if (!optics) {
      const maps = drawOpticsMaps(canvas, context, width, height, radius);
      const filter = createFilter(`admin-glass-${++nextId}`, maps, width, height);
      registry.append(filter);
      optics = {size, filter, references: 0};
      filters.set(size, optics);
    }
    optics.references++;
    surface.optics = optics;
    element.style.setProperty('--glass-filter', `url("#${optics.filter.id}")`);
    if (isTable) element.style.setProperty('--table-glass-height', `${height}px`);
  }

  const resize = new ResizeObserver(entries => entries.forEach(({target}) => update(target)));
  const visibility = new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      const surface = observed.get(target);
      if (!surface) continue;
      surface.nearViewport = isIntersecting;
      if (isIntersecting) resize.observe(target);
      else {
        resize.unobserve(target);
        release(target, surface);
      }
    }
  }, {rootMargin: '120px 0px'});

  function sync() {
    const elements = new Set(document.querySelectorAll(surfaces));
    for (const [element, surface] of observed) {
      if (elements.has(element)) continue;
      resize.unobserve(element);
      visibility.unobserve(element);
      release(element, surface);
      observed.delete(element);
    }
    for (const element of elements) {
      if (observed.has(element)) continue;
      const isStudentCard = element.matches(studentCards);
      observed.set(element, {nearViewport: !isStudentCard, optics: null});
      if (isStudentCard) visibility.observe(element);
      else resize.observe(element);
    }
  }

  new MutationObserver(sync).observe(document.querySelector('main'), {childList:true, subtree:true});
  reduced.addEventListener('change', () => observed.forEach((_, element) => update(element)));
  if (studentTable) window.addEventListener('resize', () => update(studentTable));
  sync();
}
