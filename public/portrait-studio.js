/* global module */
/**
 * Valley Security System - AI Portrait Studio
 * Unified client-side portrait pipeline:
 * 1. Background segmentation (MediaPipe SelfieSegmentation AI -> pure white #FFFFFF, with smart BFS flood-fill fallback)
 * 2. Foreground-aware studio quality enhancement (adaptive exposure, dynamic range stretch, vibrance & subtle unsharp clarity)
 * 3. Crisp ID-card portrait sizing & JPEG encoding
 */
(function (root) {
  'use strict';

  var segQueue = Promise.resolve();

  function clamp(val, min, max) {
    return val < min ? min : (val > max ? max : val);
  }

  function smoothstep(t) {
    var x = clamp(t, 0, 1);
    return x * x * (3 - 2 * x);
  }

  /**
   * Computes a foreground alpha mask (0=background, 255=foreground) using
   * border-color density anchors and 4-connected BFS flood-fill.
   * Aborts safely (all 255) if flood-fill would erase more than 82% of pixels.
   */
  function computeFloodFillMask(rgbaData, width, height, threshold) {
    var total = width * height;
    var alphaMask = new Uint8Array(total);
    alphaMask.fill(255);
    if (!rgbaData || total < 16) return alphaMask;

    var thr = typeof threshold === 'number' ? threshold : 55;
    var step = Math.max(2, Math.floor(Math.min(width, height) / 80));
    var upperSideLimit = Math.max(10, Math.floor(height * 0.65));
    var borderPixels = [];

    // Sample top edge and upper side edges only — bottom edge is almost always the subject's torso/uniform
    for (var x = 0; x < width; x += step) {
      var topIdx = x * 4;
      borderPixels.push({ r: rgbaData[topIdx], g: rgbaData[topIdx + 1], b: rgbaData[topIdx + 2] });
    }
    for (var y = step; y < upperSideLimit; y += step) {
      var lIdx = (y * width) * 4;
      var rIdx = (y * width + (width - 1)) * 4;
      borderPixels.push({ r: rgbaData[lIdx], g: rgbaData[lIdx + 1], b: rgbaData[lIdx + 2] });
      borderPixels.push({ r: rgbaData[rIdx], g: rgbaData[rIdx + 1], b: rgbaData[rIdx + 2] });
    }

    function dist(a, b) {
      var dr = a.r - b.r;
      var dg = a.g - b.g;
      var db = a.b - b.b;
      return Math.sqrt(dr * dr + dg * dg + db * db);
    }

    var anchors = [];
    var scored = borderPixels.map(function (p) {
      var count = 0;
      for (var j = 0; j < borderPixels.length; j++) {
        if (dist(p, borderPixels[j]) < 26) count++;
      }
      return { p: p, count: count };
    });
    scored.sort(function (a, b) { return b.count - a.count; });

    var minAnchorCount = Math.max(2, borderPixels.length * 0.12);
    for (var i = 0; i < scored.length && anchors.length < 4; i++) {
      if (scored[i].count < minAnchorCount) break;
      var cand = scored[i].p;
      var tooClose = false;
      for (var k = 0; k < anchors.length; k++) {
        if (dist(cand, anchors[k]) < 30) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) anchors.push(cand);
    }
    if (anchors.length === 0) {
      anchors.push({ r: rgbaData[0], g: rgbaData[1], b: rgbaData[2] });
    }

    function matchesAnchor(r, g, b) {
      var p = { r: r, g: g, b: b };
      for (var i = 0; i < anchors.length; i++) {
        if (dist(p, anchors[i]) < thr) return true;
      }
      return false;
    }

    var visited = new Uint8Array(total);
    var queue = new Int32Array(total);
    var qHead = 0;
    var qTail = 0;

    function pushSeed(px, py) {
      var idx = py * width + px;
      if (!visited[idx]) {
        visited[idx] = 1;
        queue[qTail++] = idx;
      }
    }

    // Seed from top edge and side edges only so flood-fill flows downward around shoulders without entering torso
    for (var sx = 0; sx < width; sx++) {
      pushSeed(sx, 0);
    }
    for (var sy = 1; sy < height - 1; sy++) {
      pushSeed(0, sy);
      pushSeed(width - 1, sy);
    }

    var bgCount = 0;
    while (qHead < qTail) {
      var pos = queue[qHead++];
      var pIdx = pos * 4;
      if (!matchesAnchor(rgbaData[pIdx], rgbaData[pIdx + 1], rgbaData[pIdx + 2])) {
        continue;
      }
      alphaMask[pos] = 0;
      bgCount++;

      var cx = pos % width;
      var cy = (pos - cx) / width;
      if (cx > 0) pushSeed(cx - 1, cy);
      if (cx + 1 < width) pushSeed(cx + 1, cy);
      if (cy > 0) pushSeed(cx, cy - 1);
      if (cy + 1 < height) pushSeed(cx, cy + 1);
    }

    // Safety guard: never allow flood-fill to wipe out the foreground subject
    if (bgCount / total > 0.82) {
      alphaMask.fill(255);
      return alphaMask;
    }

    // Soft 1-pixel edge feathering along background-foreground transitions
    var copy = new Uint8Array(alphaMask);
    for (var fy = 1; fy < height - 1; fy++) {
      for (var fx = 1; fx < width - 1; fx++) {
        var fp = fy * width + fx;
        if (copy[fp] === 255) {
          var bgNeighbors =
            (copy[fp - 1] === 0 ? 1 : 0) +
            (copy[fp + 1] === 0 ? 1 : 0) +
            (copy[fp - width] === 0 ? 1 : 0) +
            (copy[fp + width] === 0 ? 1 : 0);
          if (bgNeighbors >= 2) alphaMask[fp] = 150;
          else if (bgNeighbors === 1) alphaMask[fp] = 205;
        }
      }
    }

    return alphaMask;
  }

  /**
   * Enhances foreground subject lighting, contrast, clarity, and sharpness
   * using luminance-preserving tone mapping + unsharp mask strictly on foreground pixels.
   * Background pixels remain untouched so the white #FFFFFF backdrop stays pure.
   */
  function enhanceForegroundPortrait(rgbaData, alphaMask, width, height) {
    var total = width * height;
    if (!rgbaData || !alphaMask || total < 64) return false;

    var hist = new Uint32Array(256);
    var lumBuf = new Float32Array(total);
    var fgCount = 0;
    var sumR = 0;
    var sumG = 0;
    var sumB = 0;

    for (var i = 0; i < total; i++) {
      var p = i * 4;
      var r = rgbaData[p];
      var g = rgbaData[p + 1];
      var b = rgbaData[p + 2];
      var lum = 0.299 * r + 0.587 * g + 0.114 * b;
      lumBuf[i] = lum;

      if (alphaMask[i] >= 160) {
        var bin = clamp(Math.round(lum), 0, 255);
        hist[bin]++;
        fgCount++;
        sumR += r;
        sumG += g;
        sumB += b;
      }
    }

    if (fgCount < 64) return false;

    function percentile(frac) {
      var target = Math.floor(fgCount * frac);
      var acc = 0;
      for (var b = 0; b < 256; b++) {
        acc += hist[b];
        if (acc >= target) return b;
      }
      return 255;
    }

    var p02 = percentile(0.02);
    var p50 = percentile(0.50);
    var p98 = percentile(0.98);
    // Avoid crushing midtones in uniformly dim portraits where p02 is already elevated
    var blackAnchor = Math.min(p02, 24);
    var span = Math.max(p98 - blackAnchor, 36);

    // Compute adaptive midtone gamma (lifts dark selfies cleanly without blowing bright ones)
    var gamma = 1.0;
    if (p50 < 108) {
      gamma = clamp(Math.log(0.47) / Math.log(Math.max(p50, 20) / 255), 0.54, 0.94);
    } else if (p50 > 180 && p98 > 242) {
      gamma = clamp(Math.log(0.62) / Math.log(Math.min(p50, 235) / 255), 1.02, 1.15);
    } else {
      gamma = 0.96;
    }

    // Build tone-mapping LUT (blends auto-levels with gamma + subtle S-curve)
    var lut = new Float32Array(256);
    var stretchFactor = Math.min(234 / span, 1.45);
    var stretchBlend = (p50 < 100) ? 0.25 : 0.48;
    for (var l = 0; l < 256; l++) {
      var stretched = clamp((l - blackAnchor) * stretchFactor + 8, 0, 255);
      var mixed = l * (1 - stretchBlend) + stretched * stretchBlend;
      var norm = clamp(mixed / 255, 0, 1);
      var curved = Math.pow(norm, gamma);
      // Mild S-curve for ID print punch
      var sCurve = curved - 0.03 * Math.sin(2 * Math.PI * curved);
      lut[l] = clamp(sCurve * 255, 0, 255);
    }

    // Gentle global color-cast neutralization (20% strength)
    var avgR = sumR / fgCount;
    var avgG = sumG / fgCount;
    var avgB = sumB / fgCount;
    var grayAvg = (avgR + avgG + avgB) / 3;
    var wbR = clamp(1 + ((grayAvg / Math.max(avgR, 1)) - 1) * 0.16, 0.92, 1.08);
    var wbG = clamp(1 + ((grayAvg / Math.max(avgG, 1)) - 1) * 0.10, 0.95, 1.05);
    var wbB = clamp(1 + ((grayAvg / Math.max(avgB, 1)) - 1) * 0.16, 0.92, 1.08);

    // Apply luminance-preserving exposure & mild saturation clarity per foreground pixel
    var satBoost = 1.05;
    for (var j = 0; j < total; j++) {
      if (alphaMask[j] === 0) continue;
      var idx = j * 4;
      var r0 = rgbaData[idx] * wbR;
      var g0 = rgbaData[idx + 1] * wbG;
      var b0 = rgbaData[idx + 2] * wbB;
      var y0 = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;
      var yTarget = lut[clamp(Math.round(y0), 0, 255)];
      var scale = y0 > 2 ? (yTarget / y0) : 1;
      // Protect highlights near pure white from clipping harshly
      if (y0 > 215 && scale > 1) {
        scale = 1 + (scale - 1) * ((255 - y0) / 40);
      }

      var r1 = r0 * scale;
      var g1 = g0 * scale;
      var b1 = b0 * scale;
      var y1 = 0.299 * r1 + 0.587 * g1 + 0.114 * b1;

      rgbaData[idx] = clamp(Math.round(y1 + (r1 - y1) * satBoost), 0, 255);
      rgbaData[idx + 1] = clamp(Math.round(y1 + (g1 - y1) * satBoost), 0, 255);
      rgbaData[idx + 2] = clamp(Math.round(y1 + (b1 - y1) * satBoost), 0, 255);
      lumBuf[j] = y1;
    }

    // Foreground-only gentle unsharp mask (3x3 clarity on details, cored against noise)
    var sharpAmount = 0.34;
    for (var sy = 1; sy < height - 1; sy++) {
      for (var sx = 1; sx < width - 1; sx++) {
        var sp = sy * width + sx;
        if (alphaMask[sp] < 200) continue;

        var blur =
          (lumBuf[sp] * 4 +
            lumBuf[sp - 1] * 2 +
            lumBuf[sp + 1] * 2 +
            lumBuf[sp - width] * 2 +
            lumBuf[sp + width] * 2 +
            lumBuf[sp - width - 1] +
            lumBuf[sp - width + 1] +
            lumBuf[sp + width - 1] +
            lumBuf[sp + width + 1]) / 16;

        var detail = lumBuf[sp] - blur;
        if (Math.abs(detail) <= 3.5) continue;

        var delta = clamp(detail * sharpAmount, -22, 22);
        var pidx = sp * 4;
        rgbaData[pidx] = clamp(Math.round(rgbaData[pidx] + delta), 0, 255);
        rgbaData[pidx + 1] = clamp(Math.round(rgbaData[pidx + 1] + delta), 0, 255);
        rgbaData[pidx + 2] = clamp(Math.round(rgbaData[pidx + 2] + delta), 0, 255);
      }
    }

    return true;
  }

  /**
   * Composites processed foreground RGBA pixels over solid pure white (#FFFFFF).
   */
  function compositeOnWhite(rgbaData, alphaMask, total) {
    for (var i = 0; i < total; i++) {
      var idx = i * 4;
      var alpha = alphaMask[i];
      if (alpha === 0) {
        rgbaData[idx] = 255;
        rgbaData[idx + 1] = 255;
        rgbaData[idx + 2] = 255;
        rgbaData[idx + 3] = 255;
      } else if (alpha < 255) {
        var a = alpha / 255;
        var inv = 255 * (1 - a);
        rgbaData[idx] = clamp(Math.round(rgbaData[idx] * a + inv), 0, 255);
        rgbaData[idx + 1] = clamp(Math.round(rgbaData[idx + 1] * a + inv), 0, 255);
        rgbaData[idx + 2] = clamp(Math.round(rgbaData[idx + 2] * a + inv), 0, 255);
        rgbaData[idx + 3] = 255;
      } else {
        rgbaData[idx + 3] = 255;
      }
    }
  }

  var _segScriptPromise = null;
  function ensureSelfieSegmentationLoaded() {
    if (typeof window === 'undefined') return Promise.resolve(false);
    if (typeof window.SelfieSegmentation === 'function') return Promise.resolve(true);
    if (_segScriptPromise) return _segScriptPromise;
    _segScriptPromise = new Promise(function (resolve) {
      try {
        var script = document.createElement('script');
        script.src = '/lib/selfie_segmentation/selfie_segmentation.js';
        script.async = true;
        script.onload = function () {
          resolve(typeof window.SelfieSegmentation === 'function');
        };
        script.onerror = function () {
          _segScriptPromise = null;
          resolve(false);
        };
        document.head.appendChild(script);
      } catch (_) {
        _segScriptPromise = null;
        resolve(false);
      }
    });
    return _segScriptPromise;
  }

  function runMediaPipeMask(img, workW, workH, timeoutMs) {
    return ensureSelfieSegmentationLoaded().then(function (ready) {
      return new Promise(function (resolve) {
        if (!ready || typeof window === 'undefined' || typeof window.SelfieSegmentation !== 'function') {
          resolve(null);
          return;
        }

        var finished = false;
        var seg = null;
        var timer = setTimeout(function () {
          if (finished) return;
          finished = true;
          try { if (seg) seg.close(); } catch (_) {}
          resolve(null);
        }, timeoutMs);

        function finishWith(mask) {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          try { if (seg) seg.close(); } catch (_) {}
          resolve(mask);
        }

        try {
          seg = new window.SelfieSegmentation({
            locateFile: function (file) {
              return window.location.origin + '/lib/selfie_segmentation/' + file;
            }
          });
        seg.setOptions({ modelSelection: 0 });
        seg.onResults(function (results) {
          try {
            if (!results || !results.segmentationMask) {
              finishWith(null);
              return;
            }
            var maskCanvas = document.createElement('canvas');
            maskCanvas.width = workW;
            maskCanvas.height = workH;
            var maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true });
            maskCtx.drawImage(results.segmentationMask, 0, 0, workW, workH);
            var mData = maskCtx.getImageData(0, 0, workW, workH).data;
            var total = workW * workH;
            var alphaMask = new Uint8Array(total);
            var lowerVal = 115;
            var upperVal = 235;
            var range = upperVal - lowerVal;
            var fgPixels = 0;

            for (var i = 0; i < total; i++) {
              var mv = mData[i * 4];
              if (mv <= lowerVal) {
                alphaMask[i] = 0;
              } else if (mv >= upperVal) {
                alphaMask[i] = 255;
                fgPixels++;
              } else {
                var a = smoothstep((mv - lowerVal) / range);
                // Slightly tighten transition tail to prevent colored halos around hair
                var weighted = Math.round(Math.pow(a, 1.12) * 255);
                alphaMask[i] = weighted;
                if (weighted >= 128) fgPixels++;
              }
            }

            // Guard: an ID portrait should retain at least 18% foreground subject; otherwise fall back to flood-fill
            if (fgPixels / total < 0.18) {
              finishWith(null);
              return;
            }
            finishWith(alphaMask);
          } catch (_) {
            finishWith(null);
          }
        });

        Promise.resolve(seg.send({ image: img })).catch(function () {
          finishWith(null);
        });
      } catch (_) {
        finishWith(null);
      }
      });
    });
  }

  function encodeOutputCanvas(workCanvas, targetWidth, targetHeight, outputMaxDim, quality) {
    var outW = workCanvas.width;
    var outH = workCanvas.height;

    if (targetWidth && targetHeight) {
      outW = targetWidth;
      outH = targetHeight;
    } else if (targetWidth) {
      outH = Math.max(1, Math.round((workCanvas.height * targetWidth) / workCanvas.width));
      outW = targetWidth;
    } else if (outputMaxDim && (outW > outputMaxDim || outH > outputMaxDim)) {
      if (outW >= outH) {
        outH = Math.max(1, Math.round((outH * outputMaxDim) / outW));
        outW = outputMaxDim;
      } else {
        outW = Math.max(1, Math.round((outW * outputMaxDim) / outH));
        outH = outputMaxDim;
      }
    }

    var outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    var outCtx = outCanvas.getContext('2d');
    outCtx.fillStyle = '#FFFFFF';
    outCtx.fillRect(0, 0, outW, outH);
    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = 'high';
    outCtx.drawImage(workCanvas, 0, 0, outW, outH);

    return {
      dataUrl: outCanvas.toDataURL('image/jpeg', quality),
      width: outW,
      height: outH
    };
  }

  /**
   * Main async entry point for removing background to white and enhancing portrait quality.
   */
  function processPortrait(base64Str, options) {
    var opts = options || {};
    var maxDim = opts.maxDim || 640;
    var outputMaxDim = opts.outputMaxDim || null;
    var targetWidth = opts.targetWidth || null;
    var targetHeight = opts.targetHeight || null;
    var threshold = typeof opts.threshold === 'number' ? opts.threshold : 55;
    var quality = typeof opts.quality === 'number' ? opts.quality : 0.88;
    var shouldEnhance = opts.enhance !== false;
    var shouldMakeWhite = opts.whiteBackground !== false;
    var timeoutMs = opts.timeoutMs || 8000;
    var t0 = Date.now();

    if (!base64Str || typeof base64Str !== 'string' || !base64Str.startsWith('data:image/')) {
      return Promise.resolve({
        dataUrl: base64Str,
        bgRemoved: false,
        enhanced: false,
        method: 'passthrough',
        width: 0,
        height: 0,
        durationMs: 0
      });
    }

    var job = segQueue.then(function () {
      return new Promise(function (resolve) {
        var img = new Image();
        img.onload = async function () {
          try {
            var workW = img.width || 300;
            var workH = img.height || 400;
            if (workW > maxDim || workH > maxDim) {
              if (workW >= workH) {
                workH = Math.max(1, Math.round((workH * maxDim) / workW));
                workW = maxDim;
              } else {
                workW = Math.max(1, Math.round((workW * maxDim) / workH));
                workH = maxDim;
              }
            }

            var workCanvas = document.createElement('canvas');
            workCanvas.width = workW;
            workCanvas.height = workH;
            var ctx = workCanvas.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0, workW, workH);

            var imgData = ctx.getImageData(0, 0, workW, workH);
            var alphaMask = null;
            var method = 'none';

            if (shouldMakeWhite) {
              alphaMask = await runMediaPipeMask(img, workW, workH, timeoutMs);
              if (alphaMask) {
                method = 'mediapipe';
              } else {
                alphaMask = computeFloodFillMask(imgData.data, workW, workH, threshold);
                method = 'floodfill';
              }
            } else {
              alphaMask = new Uint8Array(workW * workH);
              alphaMask.fill(255);
            }

            var enhanced = false;
            if (shouldEnhance) {
              enhanced = enhanceForegroundPortrait(imgData.data, alphaMask, workW, workH);
            }

            if (shouldMakeWhite) {
              compositeOnWhite(imgData.data, alphaMask, workW * workH);
            }

            ctx.putImageData(imgData, 0, 0);
            var encoded = encodeOutputCanvas(workCanvas, targetWidth, targetHeight, outputMaxDim, quality);

            var resObj = {
              dataUrl: encoded.dataUrl,
              bgRemoved: shouldMakeWhite,
              enhanced: enhanced,
              method: method,
              width: encoded.width,
              height: encoded.height,
              durationMs: Date.now() - t0
            };
            api.lastResult = {
              bgRemoved: resObj.bgRemoved,
              enhanced: resObj.enhanced,
              method: resObj.method,
              width: resObj.width,
              height: resObj.height,
              durationMs: resObj.durationMs
            };
            resolve(resObj);
          } catch (err) {
            console.warn('VSAPortraitStudio processing fallback:', err);
            resolve({
              dataUrl: base64Str,
              bgRemoved: false,
              enhanced: false,
              method: 'passthrough',
              width: img.width || 0,
              height: img.height || 0,
              durationMs: Date.now() - t0
            });
          }
        };
        img.onerror = function () {
          resolve({
            dataUrl: base64Str,
            bgRemoved: false,
            enhanced: false,
            method: 'passthrough',
            width: 0,
            height: 0,
            durationMs: Date.now() - t0
          });
        };
        img.src = base64Str;
      });
    });

    segQueue = job.catch(function () {});
    return job;
  }

  function removePortraitBackground(base64Str, threshold, options) {
    var merged = Object.assign({ threshold: threshold }, options || {});
    return processPortrait(base64Str, merged).then(function (res) {
      return res.dataUrl;
    });
  }

  var api = {
    processPortrait: processPortrait,
    removePortraitBackground: removePortraitBackground,
    computeFloodFillMask: computeFloodFillMask,
    enhanceForegroundPortrait: enhanceForegroundPortrait,
    compositeOnWhite: compositeOnWhite
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.VSAPortraitStudio = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
