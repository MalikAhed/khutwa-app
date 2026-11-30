const vertexSource = `
attribute vec2 corner;
attribute vec4 lensBounds;
attribute vec2 lensShape;
uniform vec2 viewport;
varying vec2 point;
varying vec4 bounds;
varying vec2 shape;

void main() {
  bounds = lensBounds;
  shape = lensShape;
  point = bounds.xy + corner * bounds.zw;
  gl_Position = vec4(point / viewport * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
}
`;

const fragmentSource = `
precision highp float;
uniform sampler2D wallpaper, profiles;
uniform vec4 photo;
varying vec2 point;
varying vec4 bounds;
varying vec2 shape;

vec3 backdrop(vec2 p) {
  return texture2D(wallpaper, (p - photo.xy) / photo.zw).rgb;
}

vec2 curve(float edge, float depth) {
  vec4 sampleValue = texture2D(profiles, vec2((min(depth, 100.) + .5) / 101., (edge + .5) / 4.));
  return vec2((sampleValue.r * 65280. + sampleValue.g * 255.) / 65535. * 300. - 20.,
              (sampleValue.b * 65280. + sampleValue.a * 255.) / 65535.);
}

float bell(float value) {
  return exp(-value * value);
}

void main() {
  float radius = shape.x;
  float fit = shape.y;
  vec2 halfSize = bounds.zw * .5;
  vec2 local = point - bounds.xy - halfSize;
  vec2 edge = abs(local) - (halfSize - radius);
  vec2 corner = max(edge, 0.);
  float cornerDistance = length(corner);
  float distance = cornerDistance + min(max(edge.x, edge.y), 0.) - radius;
  float coverage = clamp(.5 - distance, 0., 1.);
  if (coverage == 0.) discard;

  vec2 normal = cornerDistance > 0. ? sign(local) * corner / cornerDistance
    : sign(local) * (edge.x > edge.y ? vec2(1., 0.) : vec2(0., 1.));
  float depth = max(-distance, 0.) / fit;
  float tint = clamp(.04 - .065 * local.x / halfSize.x - .012 * local.y / halfSize.y, 0., .12);
  float rimDepth = max(normal.x < 0. ? 85. : (normal.x > 0. ? 100. : 0.),
                       normal.y < 0. ? 58. : (normal.y > 0. ? 70. : 0.));
  if (depth >= rimDepth) {
    // Past the profile's last sample, the glass only adds its face tint.
    gl_FragColor = vec4(vec3(tint), tint);
    return;
  }

  vec2 weights = normal * normal;
  vec2 optics = vec2(0.);
  if (weights.x > 0.) optics += weights.x * curve(normal.x < 0. ? 2. : 3., depth);
  if (weights.y > 0.) optics += weights.y * curve(normal.y < 0. ? 0. : 1., depth);
  float tangent = dot(vec2(-normal.y, normal.x), local / halfSize * vec2(424., 264.));
  vec2 displacement = -normal * optics.x + vec2(normal.y, -normal.x) * tangent * optics.y;
  displacement.x *= 1. - .92 * sqrt(abs(normal.y)) * clamp(normal.x * 3., 0., 1.);

  float incidence = clamp(dot(normal, vec2(-.515, -.857)), 0., 1.);
  float edgeBlend = bell((depth - .35) / .75) * (.65 - .40 * incidence);
  vec2 samplePoint = point + displacement * fit;
  vec2 dispersion = normal * (.18 + clamp(optics.x / 160., 0., 1.) * 2.5) * fit;
  vec3 color = vec3(backdrop(samplePoint - dispersion).r,
                   backdrop(samplePoint).g,
                   backdrop(samplePoint + dispersion).b);
  float rim = bell((depth - 1.6) / 1.25) * (.12 + .65 * incidence);
  float dark = bell((depth - 3.5) / 1.4) * (.015 + .035 * (1. - incidence));
  float reflection = bell((depth - 26.) / 4.5) * pow(max(0., -normal.y), 20.) * .16;
  color = mix(color, vec3(1.), tint) * (1. - dark);
  color = mix(mix(color, vec3(1.), rim), vec3(1.), reflection);
  if (edgeBlend > .001) color = mix(color, backdrop(point), edgeBlend);
  gl_FragColor = vec4(color * coverage, coverage);
}
`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
  return shader;
}

function bindTexture(gl, unit) {
  gl.activeTexture(gl.TEXTURE0 + unit);
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

function setup(gl, profiles) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
    const shader = compile(gl, type, source);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  for (const [name, size, offset] of [['corner', 2, 0], ['lensBounds', 4, 8], ['lensShape', 2, 24]]) {
    const location = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, 32, offset);
  }

  const names = ['viewport', 'photo', 'wallpaper', 'profiles'];
  const uniforms = Object.fromEntries(names.map(name => [name, gl.getUniformLocation(program, name)]));
  gl.uniform1i(uniforms.wallpaper, 0);
  gl.uniform1i(uniforms.profiles, 1);
  bindTexture(gl, 1);

  // Store the uploaded v2 curves as two 16-bit values per sample.
  const samples = 101;
  const data = new Uint8Array(samples * profiles.length * 4);
  profiles.forEach(({refraction, compression}, row) => {
    for (let depth = 0; depth < samples; depth++) {
      const index = (row * samples + depth) * 4;
      const amount = Math.round(((refraction[depth] ?? 0) + 20) / 300 * 65535);
      const tangent = Math.round((compression[depth] ?? 0) * 65535);
      data[index] = amount >> 8;
      data[index + 1] = amount & 255;
      data[index + 2] = tangent >> 8;
      data[index + 3] = tangent & 255;
    }
  });
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, samples, profiles.length, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  bindTexture(gl, 0);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  return uniforms;
}

export function mountAdminGlassCanvas({surfaces, profiles, fallback}) {
  const wallpaper = () => getComputedStyle(document.body, '::before');
  const photoUrl = wallpaper().backgroundImage.match(/^url\("(.+)"\)$/)?.[1];
  if (!photoUrl) return false;
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl', {antialias: false, failIfMajorPerformanceCaveat: true});
  if (!gl) return false;
  let uniforms;
  try {
    uniforms = setup(gl, profiles);
  } catch {
    return false;
  }

  canvas.className = 'admin-glass-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.hidden = true;
  document.body.append(canvas);
  const image = new Image();
  const table = document.querySelector('#students-panel');
  const reduced = matchMedia('(prefers-reduced-transparency: reduce), (forced-colors: active)');
  const visible = new Set();
  let targets = new Set();
  let frame = 0;
  let ready = false;
  const corners = [[0, 0], [1, 0], [0, 1], [0, 1], [1, 0], [1, 1]];
  let vertices = new Float32Array(0);

  function schedule() {
    if (!frame && ready && !reduced.matches) frame = requestAnimationFrame(draw);
  }

  function draw() {
    frame = 0;
    if (reduced.matches) return;
    const {width, height} = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const ratio = Math.min(devicePixelRatio, 2);
    const pixelsWide = Math.round(width * ratio);
    const pixelsHigh = Math.round(height * ratio);
    if (canvas.width !== pixelsWide || canvas.height !== pixelsHigh) {
      canvas.width = pixelsWide;
      canvas.height = pixelsHigh;
      gl.viewport(0, 0, pixelsWide, pixelsHigh);
    }

    const style = wallpaper();
    const zoom = Math.max(width / image.naturalWidth, height / image.naturalHeight);
    const photoWidth = image.naturalWidth * zoom;
    const photoHeight = image.naturalHeight * zoom;
    gl.uniform2f(uniforms.viewport, width, height);
    gl.uniform4f(uniforms.photo, (width - photoWidth) * parseFloat(style.backgroundPositionX) / 100,
      (height - photoHeight) * parseFloat(style.backgroundPositionY) / 100, photoWidth, photoHeight);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // Submit the visible glass surfaces together, in their document paint order.
    const required = visible.size * corners.length * 8;
    if (vertices.length < required) vertices = new Float32Array(required);
    let offset = 0;
    for (const element of targets) {
      if (!visible.has(element)) continue;
      let {left, top, width: lensWidth, height: lensHeight} = element.getBoundingClientRect();
      if (!lensWidth || !lensHeight || top >= height || top + lensHeight <= 0) continue;
      const lensStyle = getComputedStyle(element);
      if (element === table) {
        left += element.clientLeft;
        top += element.clientTop;
        lensWidth = element.clientWidth;
        const overhang = parseFloat(lensStyle.getPropertyValue('--table-glass-overhang'));
        const cappedHeight = Math.min(element.clientHeight, height + 2 * overhang);
        top = Math.min(Math.max(top, -overhang), top + element.clientHeight - cappedHeight);
        lensHeight = cappedHeight;
      }
      const radius = Math.min(parseFloat(lensStyle.borderTopLeftRadius), lensWidth / 2, lensHeight / 2);
      const fit = Math.min(lensWidth / 848, lensHeight / 528);
      for (const [x, y] of corners) {
        vertices.set([x, y, left, top, lensWidth, lensHeight, radius, fit], offset);
        offset += 8;
      }
    }
    gl.bufferData(gl.ARRAY_BUFFER, vertices.subarray(0, offset), gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, offset / 8);
  }

  const resize = new ResizeObserver(schedule);
  const visibility = new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      if (!targets.has(target)) continue;
      if (isIntersecting) visible.add(target);
      else visible.delete(target);
    }
    schedule();
  }, {rootMargin: '120px 0px'});
  const mutation = new MutationObserver(sync);

  function sync() {
    const next = new Set(document.querySelectorAll(surfaces));
    for (const element of targets) {
      if (next.has(element)) continue;
      visibility.unobserve(element);
      resize.unobserve(element);
      visible.delete(element);
    }
    for (const element of next) {
      if (targets.has(element)) continue;
      visibility.observe(element);
      resize.observe(element);
    }
    targets = next;
    schedule();
  }

  function updateVisibility() {
    canvas.hidden = reduced.matches || !ready;
    if (!reduced.matches && !image.src) image.src = photoUrl;
    schedule();
  }

  function switchToFallback() {
    cancelAnimationFrame(frame);
    resize.disconnect();
    mutation.disconnect();
    visibility.disconnect();
    reduced.removeEventListener('change', updateVisibility);
    window.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', schedule);
    canvas.remove();
    image.onload = image.onerror = null;
    fallback();
  }

  image.onload = () => {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    ready = true;
    updateVisibility();
  };
  image.onerror = switchToFallback;
  canvas.addEventListener('webglcontextlost', switchToFallback, {once: true});
  reduced.addEventListener('change', updateVisibility);
  window.addEventListener('scroll', schedule, {passive: true});
  window.addEventListener('resize', schedule);
  resize.observe(document.documentElement);
  mutation.observe(document.querySelector('main'), {childList: true, subtree: true});
  sync();
  updateVisibility();
  return true;
}
