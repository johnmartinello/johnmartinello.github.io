(function () {
  var canvas = document.getElementById("water");
  if (!canvas) return;

  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  var ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return;

  var CELL = 13;
  var DOT = 4;
  var STEP_MS = 1000 / 60;
  var MAX_STEPS = 4;
  var FRAME_GAP = 30;
  var READ_RADIUS = 18;
  var alphaMin = 0.05;
  var alphaMax = 0.62;
  var BAYER = new Float32Array([
    0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46,
    6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49,
    17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
  ]);
  for (var bi = 0; bi < 64; bi++) BAYER[bi] = (BAYER[bi] + 0.5) / 64;
  var palette = {
    bg: "#070706",
    green0: [16, 92, 58],
    greenD: [14, 70, 18],
    blue0: [22, 96, 150],
    blueD: [12, 36, 80],
    splash0: [20, 164, 110],
    splashD: [18, -24, 100],
  };

  var HASH = new Float32Array(256 * 256);
  for (var hy = 0; hy < 256; hy++) {
    for (var hx = 0; hx < 256; hx++) {
      var n = Math.imul(hx, 374761393) + Math.imul(hy, 668265263);
      n = Math.imul(n ^ (n >>> 13), 1274126177);
      HASH[hy * 256 + hx] = ((n ^ (n >>> 16)) >>> 0) / 4294967296;
    }
  }

  var cols = 0;
  var rows = 0;
  var dpr = 0;
  var raf = 0;
  var last = 0;
  var lastRender = 0;
  var accum = 0;
  var time = 0;
  var running = false;
  var resizePending = false;
  var maskDirty = true;
  var maskScheduled = false;
  var ripples = [];
  var ambientTimer = 0;
  var warp = new Float32Array(0);
  var warpNext = new Float32Array(0);
  var energy = new Float32Array(0);
  var hold = new Float32Array(0);
  var readMask = new Float32Array(0);
  var tone = new Float32Array(0);
  var dotR = new Uint8Array(0);
  var dotG = new Uint8Array(0);
  var dotB = new Uint8Array(0);
  var dotCanvas = null;
  var dotCtx = null;
  var dotImage = null;
  var bgRgb = [7, 7, 6];
  var textRange = document.createRange();

  function hash(ix, iy) {
    return HASH[(iy & 255) * 256 + (ix & 255)];
  }

  function fade(t) {
    return t * t * (3 - 2 * t);
  }

  function noise(x, y) {
    var x0 = Math.floor(x);
    var y0 = Math.floor(y);
    var tx = fade(x - x0);
    var ty = fade(y - y0);
    var a = hash(x0, y0);
    var b = hash(x0 + 1, y0);
    var c = hash(x0, y0 + 1);
    var d = hash(x0 + 1, y0 + 1);
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  }

  function fbm(x, y) {
    return noise(x, y) * 0.65 + noise(x * 2.05 + 4.2, y * 2.05 - 1.7) * 0.35;
  }

  function channel(value) {
    if (value < 0) return 0;
    if (value > 255) return 255;
    return Math.round(value);
  }

  function parseBg(color) {
    var raw = (color || "").trim();
    var hex = raw.charAt(0) === "#" ? raw.slice(1) : "";
    if (hex.length === 3) {
      hex =
        hex.charAt(0) +
        hex.charAt(0) +
        hex.charAt(1) +
        hex.charAt(1) +
        hex.charAt(2) +
        hex.charAt(2);
    }
    if (hex.length !== 6) return bgRgb;
    var n = parseInt(hex, 16);
    if (isNaN(n)) return bgRgb;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function composite(value, bright, base) {
    return channel(base + (value - base) * bright);
  }

  function readTriplet(style, name, fallback) {
    var raw = style.getPropertyValue(name);
    if (!raw) return fallback;
    var parts = raw.split(",");
    if (parts.length < 3) return fallback;
    var values = [parseFloat(parts[0]), parseFloat(parts[1]), parseFloat(parts[2])];
    if (isNaN(values[0]) || isNaN(values[1]) || isNaN(values[2])) return fallback;
    return values;
  }

  function readPalette() {
    var style = getComputedStyle(document.documentElement);
    var bg = style.getPropertyValue("--water-bg").trim();
    if (bg) palette.bg = bg;
    palette.green0 = readTriplet(style, "--water-green-0", palette.green0);
    palette.greenD = readTriplet(style, "--water-green-d", palette.greenD);
    palette.blue0 = readTriplet(style, "--water-blue-0", palette.blue0);
    palette.blueD = readTriplet(style, "--water-blue-d", palette.blueD);
    palette.splash0 = readTriplet(style, "--water-splash-0", palette.splash0);
    palette.splashD = readTriplet(style, "--water-splash-d", palette.splashD);
    var nextMin = parseFloat(style.getPropertyValue("--water-alpha-min"));
    var nextMax = parseFloat(style.getPropertyValue("--water-alpha-max"));
    if (!isNaN(nextMin)) alphaMin = nextMin;
    if (!isNaN(nextMax)) alphaMax = nextMax;
    if (alphaMax < alphaMin + 0.05) alphaMax = alphaMin + 0.05;
    bgRgb = parseBg(palette.bg);
  }

  function applyResize() {
    resizePending = false;
    var w = canvas.clientWidth;
    var h = canvas.clientHeight;
    if (w < 1 || h < 1) return false;
    var nextDpr = Math.min(window.devicePixelRatio || 1, 2);
    var nextCols = Math.max(2, Math.ceil(w / CELL));
    var nextRows = Math.max(2, Math.ceil(h / CELL));
    var nextW = Math.max(1, Math.floor(w * nextDpr));
    var nextH = Math.max(1, Math.floor(h * nextDpr));
    if (
      nextCols === cols &&
      nextRows === rows &&
      nextDpr === dpr &&
      canvas.width === nextW &&
      canvas.height === nextH
    ) {
      return false;
    }
    dpr = nextDpr;
    canvas.width = nextW;
    canvas.height = nextH;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
    if (nextCols !== cols || nextRows !== rows) {
      cols = nextCols;
      rows = nextRows;
      var count = cols * rows;
      warp = new Float32Array(count);
      warpNext = new Float32Array(count);
      energy = new Float32Array(count);
      readMask = new Float32Array(count);
      hold = new Float32Array(count);
      tone = new Float32Array(count);
      dotR = new Uint8Array(count);
      dotG = new Uint8Array(count);
      dotB = new Uint8Array(count);
      for (var y = 0; y < rows; y++) {
        var row = y * cols;
        for (var x = 0; x < cols; x++) hold[row + x] = 0.9 + hash(x, y) * 0.03;
      }
    }
    maskDirty = true;
    return true;
  }

  function paint() {
    if (resizePending) applyResize();
    if (maskDirty) rebuildMask();
    draw();
  }

  function requestResize() {
    resizePending = true;
    markMask();
  }

  function paintBox(l, t, r, b) {
    var x0 = Math.floor((l - READ_RADIUS) / CELL);
    var y0 = Math.floor((t - READ_RADIUS) / CELL);
    var x1 = Math.floor((r + READ_RADIUS) / CELL);
    var y1 = Math.floor((b + READ_RADIUS) / CELL);
    if (x0 < 0) x0 = 0;
    if (y0 < 0) y0 = 0;
    if (x1 >= cols) x1 = cols - 1;
    if (y1 >= rows) y1 = rows - 1;
    for (var y = y0; y <= y1; y++) {
      var py = (y + 0.5) * CELL;
      var row = y * cols;
      for (var x = x0; x <= x1; x++) {
        var px = (x + 0.5) * CELL;
        var dx = px < l ? l - px : px > r ? px - r : 0;
        var dy = py < t ? t - py : py > b ? py - b : 0;
        var dist = dx === 0 && dy === 0 ? 0 : Math.sqrt(dx * dx + dy * dy);
        var near = dist / READ_RADIUS;
        if (near >= 1) continue;
        var i = row + x;
        if (near < readMask[i]) readMask[i] = near;
      }
    }
  }

  function rebuildMask() {
    maskDirty = false;
    if (!readMask.length) return;
    readMask.fill(1);
    var viewH = canvas.clientHeight;
    var roots = document.querySelectorAll("header, main, footer");
    for (var r = 0; r < roots.length; r++) {
      var walker = document.createTreeWalker(roots[r], NodeFilter.SHOW_TEXT);
      var node;
      while ((node = walker.nextNode())) {
        if (!node.textContent || !node.textContent.trim()) continue;
        textRange.selectNodeContents(node);
        var rects = textRange.getClientRects();
        for (var i = 0; i < rects.length; i++) {
          var rect = rects[i];
          if (rect.width < 2 || rect.height < 2) continue;
          if (rect.bottom < -20 || rect.top > viewH + 20) continue;
          paintBox(rect.left - 3, rect.top - 1, rect.right + 3, rect.bottom + 1);
        }
      }
    }
  }

  function markMask() {
    maskDirty = true;
    if (running || maskScheduled) return;
    maskScheduled = true;
    requestAnimationFrame(function () {
      maskScheduled = false;
      if (!running) paint();
    });
  }

  function splash(px, py, power) {
    ripples.push({
      x: px,
      y: py,
      age: 0,
      power: power,
      seed: Math.random() * Math.PI * 2,
      reach: 420 + Math.random() * 340,
      accel: 0.09 + Math.random() * 0.1,
      stretch: 0.94 + Math.random() * 0.1,
    });
    if (ripples.length > 14) ripples.shift();
    start();
  }

  function stamp(px, py, amount) {
    if (amount <= 0.02) return;
    var cx = px / CELL;
    var cy = py / CELL;
    var x0 = Math.max(0, Math.floor(cx) - 1);
    var y0 = Math.max(0, Math.floor(cy) - 1);
    var x1 = Math.min(cols - 1, x0 + 2);
    var y1 = Math.min(rows - 1, y0 + 2);
    for (var y = y0; y <= y1; y++) {
      for (var x = x0; x <= x1; x++) {
        var dx = x + 0.5 - cx;
        var dy = y + 0.5 - cy;
        var fall = 1 - Math.sqrt(dx * dx + dy * dy) / 1.15;
        if (fall <= 0) continue;
        var i = y * cols + x;
        var hit = amount * fall;
        if (hit > energy[i]) energy[i] = hit;
        warp[i] += hit * 0.45;
      }
    }
  }

  function imprint() {
    energy.fill(0);
    for (var r = 0; r < ripples.length; r++) {
      var ripple = ripples[r];
      var growth = 1 - Math.exp(-ripple.age * ripple.accel);
      var fadeOut = Math.exp(-ripple.age * 0.55) * ripple.power;
      if (fadeOut < 0.04) continue;
      var steps = 36 + Math.floor(growth * 48);
      for (var s = 0; s < steps; s++) {
        var ang = (s / steps) * Math.PI * 2;
        var wobble = 1 + Math.sin(ang * 3 + ripple.seed) * 0.06;
        var radius = ripple.reach * growth * wobble;
        var ca = Math.cos(ang);
        var sa = Math.sin(ang) * ripple.stretch;
        var fx = ripple.x + ca * radius;
        var fy = ripple.y + sa * radius;
        var sea = fbm(fx * 0.02 + ripple.seed, fy * 0.02) - 0.5;
        var chaos = sea * growth * 18;
        stamp(fx + ca * chaos, fy + sa * chaos, fadeOut);
      }
    }
  }

  function settle() {
    for (var y = 0; y < rows; y++) {
      for (var x = 0; x < cols; x++) {
        var i = y * cols + x;
        var sum = warp[i];
        var count = 1;
        if (x > 0) {
          sum += warp[i - 1];
          count++;
        }
        if (x < cols - 1) {
          sum += warp[i + 1];
          count++;
        }
        if (y > 0) {
          sum += warp[i - cols];
          count++;
        }
        if (y < rows - 1) {
          sum += warp[i + cols];
          count++;
        }
        var value = (sum / count) * hold[i];
        warpNext[i] = value < 0.012 ? 0 : value;
      }
    }
    var swap = warp;
    warp = warpNext;
    warpNext = swap;
  }

  function stepSim() {
    for (var i = ripples.length - 1; i >= 0; i--) {
      ripples[i].age += STEP_MS / 1000;
      if (ripples[i].age > 5.2) ripples.splice(i, 1);
    }
    imprint();
    settle();
    time += STEP_MS / 1000;
  }

  function shadeCells() {
    var field = warp;
    var hits = energy;
    var t = time;
    var base = bgRgb;
    for (var y = 0; y < rows; y++) {
      var row = y * cols;
      for (var x = 0; x < cols; x++) {
        var i = row + x;
        var swell = field[i];
        var hit = hits[i];
        var n1 = fbm(x * 0.055 + t * 0.04 + swell * 0.9, y * 0.045 - t * 0.025);
        var n2 = fbm(x * 0.04 + n1 * 3.4 + swell * 1.8, y * 0.08 + n1 * 1.6 + t * 0.035);
        var wave = Math.sin(n1 * 7.2 + n2 * 4.4 + y * 0.1 + t * 0.42 + swell * 0.35);
        var crest = 0;
        if (wave > 0.22) {
          var chop = fbm(x * 0.16 + 2.4, y * 0.14 - t * 0.05 + n2);
          if (chop > 0.2) {
            crest = Math.pow((wave - 0.22) / 0.78, 1.15) * (0.4 + chop * 0.85);
          }
        }
        var tide = fbm(x * 0.018 + 5.4, y * 0.016 - t * 0.01);
        var mix = fade(tide);
        var splashAmt = hit < 1 ? hit : 1;
        var swellAmt = swell < 1 ? swell : 1;
        var drive = crest * 0.55 + splashAmt * 0.9 + swellAmt * 0.35;
        if (drive > 1) drive = 1;
        var value = 0.46 + drive * 0.54;
        if (value > 1) value = 1;
        tone[i] = value;
        var bright = alphaMin + (0.42 + drive * 0.58) * (alphaMax - alphaMin);
        if (bright > alphaMax) bright = alphaMax;

        var greenR = palette.green0[0] + crest * palette.greenD[0];
        var greenG = palette.green0[1] + crest * palette.greenD[1];
        var greenB = palette.green0[2] + crest * palette.greenD[2];
        var blueR = palette.blue0[0] + crest * palette.blueD[0];
        var blueG = palette.blue0[1] + crest * palette.blueD[1];
        var blueB = palette.blue0[2] + crest * palette.blueD[2];
        var red = greenR + (blueR - greenR) * mix;
        var green = greenG + (blueG - greenG) * mix;
        var blue = greenB + (blueB - greenB) * mix;
        if (splashAmt > 0.05) {
          var splashR = palette.splash0[0] + mix * palette.splashD[0];
          var splashG = palette.splash0[1] + mix * palette.splashD[1];
          var splashB = palette.splash0[2] + mix * palette.splashD[2];
          red = red * (1 - splashAmt) + splashR * splashAmt;
          green = green * (1 - splashAmt) + splashG * splashAmt;
          blue = blue * (1 - splashAmt) + splashB * splashAmt;
        }
        dotR[i] = composite(red, bright, base[0]);
        dotG[i] = composite(green, bright, base[1]);
        dotB[i] = composite(blue, bright, base[2]);
      }
    }
  }

  function ensureDots(w, h) {
    if (!dotCanvas) {
      dotCanvas = document.createElement("canvas");
      dotCtx = dotCanvas.getContext("2d", { alpha: false });
    }
    if (!dotCtx) return false;
    if (dotCanvas.width !== w || dotCanvas.height !== h) {
      dotCanvas.width = w;
      dotCanvas.height = h;
      dotImage = dotCtx.createImageData(w, h);
    }
    return !!dotImage;
  }

  function sample4(arr, x, y) {
    if (x < 0) x = 0;
    if (y < 0) y = 0;
    var x0 = x | 0;
    var y0 = y | 0;
    var tx = x - x0;
    var ty = y - y0;
    if (x0 >= cols - 1) {
      x0 = cols - 1;
      tx = 0;
    }
    if (y0 >= rows - 1) {
      y0 = rows - 1;
      ty = 0;
    }
    var x1 = x0 + 1;
    if (x1 >= cols) x1 = x0;
    var y1 = y0 + 1;
    if (y1 >= rows) y1 = y0;
    var row0 = y0 * cols;
    var row1 = y1 * cols;
    var a = arr[row0 + x0] + (arr[row0 + x1] - arr[row0 + x0]) * tx;
    var b = arr[row1 + x0] + (arr[row1 + x1] - arr[row1 + x0]) * tx;
    return a + (b - a) * ty;
  }

  function draw() {
    var viewW = canvas.clientWidth | 0;
    var viewH = canvas.clientHeight | 0;
    if (viewW < 1 || viewH < 1 || !cols) return;
    if (!ensureDots(viewW, viewH)) return;
    shadeCells();

    var w = dotCanvas.width;
    var h = dotCanvas.height;
    var data = dotImage.data;
    var bgR = bgRgb[0];
    var bgG = bgRgb[1];
    var bgB = bgRgb[2];
    var pixels = w * h;
    for (var p = 0, q = 0; p < pixels; p++, q += 4) {
      data[q] = bgR;
      data[q + 1] = bgG;
      data[q + 2] = bgB;
      data[q + 3] = 255;
    }

    var dotsX = ((w + DOT - 1) / DOT) | 0;
    var dotsY = ((h + DOT - 1) / DOT) | 0;
    for (var y = 0; y < dotsY; y++) {
      var sy = (y * DOT + DOT * 0.5) / CELL - 0.5;
      var py = y * DOT + 1;
      if (py + 1 >= h) continue;
      for (var x = 0; x < dotsX; x++) {
        var sx = (x * DOT + DOT * 0.5) / CELL - 0.5;
        if (sample4(tone, sx, sy) <= BAYER[((y & 7) << 3) + (x & 7)]) continue;
        var px = x * DOT + 1;
        if (px + 1 >= w) continue;
        var r = sample4(dotR, sx, sy) | 0;
        var g = sample4(dotG, sx, sy) | 0;
        var b = sample4(dotB, sx, sy) | 0;
        var o = (py * w + px) * 4;
        data[o] = r;
        data[o + 1] = g;
        data[o + 2] = b;
        data[o + 4] = r;
        data[o + 5] = g;
        data[o + 6] = b;
        var o2 = o + w * 4;
        data[o2] = r;
        data[o2 + 1] = g;
        data[o2 + 2] = b;
        data[o2 + 4] = r;
        data[o2 + 5] = g;
        data[o2 + 6] = b;
      }
    }

    dotCtx.putImageData(dotImage, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(dotCanvas, 0, 0, viewW, viewH);
  }

  function frame(now) {
    if (!running) return;
    if (reduced.matches) {
      stop();
      paint();
      return;
    }
    var mustDraw = false;
    if (resizePending) mustDraw = applyResize();
    var dt = now - last;
    last = now;
    if (dt > 100) dt = 100;
    if (dt < 0) dt = 0;
    accum += dt;
    var steps = 0;
    while (accum >= STEP_MS && steps < MAX_STEPS) {
      stepSim();
      accum -= STEP_MS;
      steps++;
    }
    if (steps === MAX_STEPS) accum = 0;
    if (mustDraw || now - lastRender >= FRAME_GAP) {
      if (maskDirty) rebuildMask();
      draw();
      lastRender = now;
    }
    if (!running) return;
    raf = requestAnimationFrame(frame);
  }

  function start() {
    if (running || reduced.matches) return;
    running = true;
    last = performance.now();
    accum = 0;
    lastRender = 0;
    raf = requestAnimationFrame(frame);
  }

  function stop() {
    running = false;
    cancelAnimationFrame(raf);
    raf = 0;
    clearTimeout(ambientTimer);
    ambientTimer = 0;
  }

  function scheduleAmbient() {
    clearTimeout(ambientTimer);
    if (reduced.matches || document.hidden) return;
    ambientTimer = setTimeout(function () {
      splash(
        CELL + Math.random() * Math.max(CELL, window.innerWidth - CELL * 2),
        CELL + Math.random() * Math.max(CELL, window.innerHeight - CELL * 2),
        0.75 + Math.random() * 0.45
      );
      scheduleAmbient();
    }, 2800 + Math.random() * 2600);
  }

  document.addEventListener("themechange", function () {
    readPalette();
    paint();
  });
  window.addEventListener("resize", requestResize);
  window.addEventListener("scroll", markMask, { passive: true });
  window.addEventListener(
    "pointerdown",
    function (event) {
      if (reduced.matches) return;
      splash(event.clientX, event.clientY, 1.35 + Math.random() * 0.4);
    },
    { passive: true }
  );
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) stop();
    else {
      start();
      scheduleAmbient();
    }
  });
  reduced.addEventListener("change", function () {
    if (reduced.matches) {
      stop();
      paint();
    } else {
      start();
      scheduleAmbient();
    }
  });
  if (window.MutationObserver) {
    new MutationObserver(markMask).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }
  if (window.ResizeObserver) {
    new ResizeObserver(requestResize).observe(canvas);
    new ResizeObserver(markMask).observe(document.body);
  }
  if (document.fonts) {
    var refreshMask = function () {
      markMask();
    };
    document.fonts.addEventListener("loadingdone", refreshMask);
    document.fonts.ready.then(refreshMask);
  }

  readPalette();
  resizePending = true;
  if (reduced.matches) markMask();
  else {
    start();
    scheduleAmbient();
  }
})();
