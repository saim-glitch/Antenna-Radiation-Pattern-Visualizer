import { useState, useRef, useEffect, useCallback, useMemo } from "react";

// ─── Physics Engine ─────────────────────────────────────────────────
const C = 3e8;
const PI = Math.PI;

function dipolePattern(theta, lengthWavelengths = 0.5) {
  const st = Math.sin(theta);
  if (Math.abs(st) < 1e-10) return 0;
  const kl2 = PI * lengthWavelengths;
  return Math.abs(Math.cos(kl2 * Math.cos(theta)) - Math.cos(kl2)) / Math.abs(st);
}

function patchPattern(theta, phi, W, L, freq) {
  const lambda = C / freq;
  const k = (2 * PI) / lambda;
  const kW2 = (k * W * Math.sin(theta) * Math.sin(phi)) / 2;
  const kL2 = (k * L * Math.sin(theta) * Math.cos(phi)) / 2;
  let Etheta = Math.abs(kW2) < 1e-10 ? 1 : Math.sin(kW2) / kW2;
  let Ephi = Math.abs(kL2) < 1e-10 ? 1 : Math.sin(kL2) / kL2;
  return Math.abs(Etheta * Ephi * Math.cos(theta));
}

function arrayFactor(theta, phi, Nx, Ny, dx, dy, freq, steerTheta = 0, steerPhi = 0) {
  const lambda = C / freq;
  const k = (2 * PI) / lambda;
  const psiX = k * dx * (Math.sin(theta) * Math.cos(phi) - Math.sin(steerTheta) * Math.cos(steerPhi));
  const psiY = k * dy * (Math.sin(theta) * Math.sin(phi) - Math.sin(steerTheta) * Math.sin(steerPhi));
  let afx = Nx === 1 ? 1 : Math.abs(Math.sin((Nx * psiX) / 2) / (Nx * Math.sin(psiX / 2 + 1e-15)));
  let afy = Ny === 1 ? 1 : Math.abs(Math.sin((Ny * psiY) / 2) / (Ny * Math.sin(psiY / 2 + 1e-15)));
  return afx * afy;
}

function computePattern(config) {
  const { type, freq, Nx, Ny, dx, dy, steerTheta, steerPhi } = config;
  const lambda = C / freq;
  const thetaSteps = 180;
  const phiSteps = 360;
  const data = [];
  let maxVal = 0;

  for (let ti = 0; ti <= thetaSteps; ti++) {
    const theta = (ti / thetaSteps) * PI;
    const row = [];
    for (let pi = 0; pi <= phiSteps; pi++) {
      const phi = (pi / phiSteps) * 2 * PI;
      let val = 0;
      if (type === "dipole") {
        val = dipolePattern(theta, 0.5);
      } else if (type === "patch") {
        const W = 0.49 * lambda;
        const L = 0.49 * lambda * 0.906;
        val = patchPattern(theta, phi, W, L, freq);
      } else if (type === "array") {
        const ef = dipolePattern(theta, 0.5);
        const af = arrayFactor(theta, phi, Nx, Ny, dx * lambda, dy * lambda, freq, steerTheta * PI / 180, steerPhi * PI / 180);
        val = ef * af;
      }
      row.push(val);
      if (val > maxVal) maxVal = val;
    }
    data.push(row);
  }

  // Normalize
  if (maxVal > 0) {
    for (let ti = 0; ti <= thetaSteps; ti++) {
      for (let pi = 0; pi <= phiSteps; pi++) {
        data[ti][pi] /= maxVal;
      }
    }
  }
  return { data, thetaSteps, phiSteps, maxVal };
}

function computeMetrics(config) {
  const { type, freq, Nx, Ny, dx, dy } = config;
  const lambda = C / freq;
  let directivity, gain, beamwidth3dB, sidelobeLevel;

  if (type === "dipole") {
    directivity = 1.64;
    gain = 10 * Math.log10(directivity);
    beamwidth3dB = 78;
    sidelobeLevel = -Infinity;
  } else if (type === "patch") {
    const W = 0.49 * lambda;
    directivity = (4 * PI * W * W) / (lambda * lambda) * 0.8;
    if (directivity < 5) directivity = 5;
    gain = 10 * Math.log10(directivity) - 0.5;
    beamwidth3dB = Math.round(65 * lambda / (0.49 * lambda));
    sidelobeLevel = -13.2;
  } else {
    const N = Nx * Ny;
    const arrayGainLin = N * 1.64;
    directivity = arrayGainLin;
    gain = 10 * Math.log10(directivity) - 0.3;
    beamwidth3dB = Math.max(2, Math.round(102 / (Nx * dx * (180 / PI))));
    sidelobeLevel = -13.2;
  }

  return {
    directivity: (10 * Math.log10(directivity)).toFixed(2),
    gain: gain.toFixed(2),
    beamwidth3dB,
    sidelobeLevel: sidelobeLevel === -Infinity ? "N/A" : sidelobeLevel.toFixed(1),
    efficiency: type === "dipole" ? "100%" : type === "patch" ? "~90%" : "~95%",
    lambda: lambda.toFixed(4),
    fnumber: (freq / 1e9).toFixed(3),
  };
}

// ─── Color Mapping ──────────────────────────────────────────────────
function valueToColor(v, scheme) {
  v = Math.max(0, Math.min(1, v));
  if (scheme === "thermal") {
    if (v < 0.25) return lerpColor([10, 10, 60], [200, 30, 30], v * 4);
    if (v < 0.5) return lerpColor([200, 30, 30], [240, 160, 0], (v - 0.25) * 4);
    if (v < 0.75) return lerpColor([240, 160, 0], [255, 240, 60], (v - 0.5) * 4);
    return lerpColor([255, 240, 60], [255, 255, 255], (v - 0.75) * 4);
  } else if (scheme === "electric") {
    if (v < 0.33) return lerpColor([0, 8, 30], [0, 100, 255], v * 3);
    if (v < 0.66) return lerpColor([0, 100, 255], [0, 255, 200], (v - 0.33) * 3);
    return lerpColor([0, 255, 200], [220, 255, 255], (v - 0.66) * 3);
  } else {
    if (v < 0.5) return lerpColor([20, 0, 80], [0, 200, 100], v * 2);
    return lerpColor([0, 200, 100], [255, 255, 0], (v - 0.5) * 2);
  }
}

function lerpColor(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

// ─── 3D Renderer ────────────────────────────────────────────────────
function Renderer3D({ pattern, colorScheme, showWireframe, showAxes, opacity }) {
  const canvasRef = useRef(null);
  const rotRef = useRef({ rx: -0.4, ry: 0.6 });
  const dragRef = useRef({ dragging: false, lx: 0, ly: 0 });
  const zoomRef = useRef(1.8);
  const animRef = useRef(null);

  const vertices = useMemo(() => {
    if (!pattern) return null;
    const { data, thetaSteps, phiSteps } = pattern;
    const step = 3;
    const verts = [];
    for (let ti = 0; ti <= thetaSteps; ti += step) {
      const row = [];
      for (let pi = 0; pi <= phiSteps; pi += step) {
        const theta = (ti / thetaSteps) * PI;
        const phi = (pi / phiSteps) * 2 * PI;
        const r = data[ti]?.[pi] ?? 0;
        row.push({
          x: r * Math.sin(theta) * Math.cos(phi),
          y: r * Math.sin(theta) * Math.sin(phi),
          z: r * Math.cos(theta),
          v: r,
        });
      }
      verts.push(row);
    }
    return verts;
  }, [pattern]);

  const render = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !vertices) return;
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    const rx = rotRef.current.rx;
    const ry = rotRef.current.ry;
    const zoom = zoomRef.current;
    const scale = Math.min(W, H) * 0.28 * zoom;
    const cx = W / 2;
    const cy = H / 2;

    function project(x, y, z) {
      let x1 = x;
      let y1 = y * Math.cos(rx) - z * Math.sin(rx);
      let z1 = y * Math.sin(rx) + z * Math.cos(rx);
      let x2 = x1 * Math.cos(ry) + z1 * Math.sin(ry);
      let y2 = y1;
      let z2 = -x1 * Math.sin(ry) + z1 * Math.cos(ry);
      return { sx: cx + x2 * scale, sy: cy - y2 * scale, sz: z2 };
    }

    // Axes
    if (showAxes) {
      const axes = [
        { dir: [1.3, 0, 0], label: "X", color: "#ff4466" },
        { dir: [0, 1.3, 0], label: "Y", color: "#44ff66" },
        { dir: [0, 0, 1.3], label: "Z", color: "#4488ff" },
      ];
      axes.forEach(({ dir, label, color }) => {
        const o = project(0, 0, 0);
        const e = project(dir[0], dir[1], dir[2]);
        ctx.beginPath();
        ctx.moveTo(o.sx, o.sy);
        ctx.lineTo(e.sx, e.sy);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = color;
        ctx.font = "bold 13px 'JetBrains Mono', monospace";
        ctx.fillText(label, e.sx + 6, e.sy - 6);
      });
    }

    // Draw surface
    const quads = [];
    for (let i = 0; i < vertices.length - 1; i++) {
      for (let j = 0; j < vertices[i].length - 1; j++) {
        const v00 = vertices[i][j];
        const v10 = vertices[i + 1][j];
        const v11 = vertices[i + 1][j + 1];
        const v01 = vertices[i][j + 1];
        const p00 = project(v00.x, v00.y, v00.z);
        const p10 = project(v10.x, v10.y, v10.z);
        const p11 = project(v11.x, v11.y, v11.z);
        const p01 = project(v01.x, v01.y, v01.z);
        const avgZ = (p00.sz + p10.sz + p11.sz + p01.sz) / 4;
        const avgV = (v00.v + v10.v + v11.v + v01.v) / 4;
        quads.push({ p: [p00, p10, p11, p01], z: avgZ, v: avgV });
      }
    }

    quads.sort((a, b) => a.z - b.z);

    quads.forEach(({ p, v }) => {
      const [r, g, b] = valueToColor(v, colorScheme);
      ctx.beginPath();
      ctx.moveTo(p[0].sx, p[0].sy);
      ctx.lineTo(p[1].sx, p[1].sy);
      ctx.lineTo(p[2].sx, p[2].sy);
      ctx.lineTo(p[3].sx, p[3].sy);
      ctx.closePath();
      ctx.fillStyle = `rgba(${r},${g},${b},${opacity})`;
      ctx.fill();
      if (showWireframe) {
        ctx.strokeStyle = `rgba(${r},${g},${b},0.6)`;
        ctx.lineWidth = 0.5;
        ctx.stroke();
      }
    });

    animRef.current = requestAnimationFrame(render);
  }, [vertices, colorScheme, showWireframe, showAxes, opacity]);

  useEffect(() => {
    animRef.current = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animRef.current);
  }, [render]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.parentElement.getBoundingClientRect();
    canvas.width = rect.width * window.devicePixelRatio;
    canvas.height = rect.height * window.devicePixelRatio;
    canvas.style.width = rect.width + "px";
    canvas.style.height = rect.height + "px";
    const ctx = canvas.getContext("2d");
    ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
  }, []);

  const onPointerDown = (e) => {
    dragRef.current = { dragging: true, lx: e.clientX, ly: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e) => {
    if (!dragRef.current.dragging) return;
    const dx = e.clientX - dragRef.current.lx;
    const dy = e.clientY - dragRef.current.ly;
    rotRef.current.ry += dx * 0.008;
    rotRef.current.rx += dy * 0.008;
    dragRef.current.lx = e.clientX;
    dragRef.current.ly = e.clientY;
  };
  const onPointerUp = () => { dragRef.current.dragging = false; };
  const onWheel = (e) => {
    e.preventDefault();
    zoomRef.current = Math.max(0.5, Math.min(5, zoomRef.current - e.deltaY * 0.002));
  };

  return (
    <canvas
      ref={canvasRef}
      style={{ width: "100%", height: "100%", cursor: "grab", display: "block" }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onWheel={onWheel}
    />
  );
}

// ─── 2D Polar Plot ──────────────────────────────────────────────────
function PolarPlot({ pattern, plane, colorScheme, title }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !pattern) return;
    const parent = canvas.parentElement;
    const size = Math.min(parent.clientWidth, parent.clientHeight);
    canvas.width = size * window.devicePixelRatio;
    canvas.height = size * window.devicePixelRatio;
    canvas.style.width = size + "px";
    canvas.style.height = size + "px";
    const ctx = canvas.getContext("2d");
    ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
    const cx = size / 2;
    const cy = size / 2;
    const maxR = size * 0.38;

    ctx.clearRect(0, 0, size, size);

    // Grid
    for (let i = 1; i <= 4; i++) {
      const r = (i / 4) * maxR;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, 2 * PI);
      ctx.strokeStyle = "rgba(255,255,255,0.08)";
      ctx.lineWidth = 1;
      ctx.stroke();
      const dbVal = -30 + (i / 4) * 30;
      ctx.fillStyle = "rgba(255,255,255,0.25)";
      ctx.font = "10px 'JetBrains Mono', monospace";
      ctx.fillText(`${dbVal}dB`, cx + r + 3, cy - 3);
    }

    for (let a = 0; a < 360; a += 30) {
      const rad = (a * PI) / 180;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + maxR * Math.cos(rad), cy - maxR * Math.sin(rad));
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.lineWidth = 0.8;
      ctx.stroke();
      const lx = cx + (maxR + 14) * Math.cos(rad);
      const ly = cy - (maxR + 14) * Math.sin(rad);
      ctx.fillStyle = "rgba(255,255,255,0.3)";
      ctx.font = "9px 'JetBrains Mono', monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`${a}°`, lx, ly);
    }

    // Pattern
    const { data, thetaSteps, phiSteps } = pattern;
    const phiSlice = plane === "E" ? 0 : Math.round(phiSteps / 4);

    ctx.beginPath();
    for (let ti = 0; ti <= thetaSteps; ti++) {
      const theta = (ti / thetaSteps) * PI;
      const val = data[ti]?.[phiSlice] ?? 0;
      const dB = val > 1e-10 ? Math.max(-30, 20 * Math.log10(val)) : -30;
      const normR = ((dB + 30) / 30) * maxR;
      const angle = theta;
      const px = cx + normR * Math.sin(angle);
      const py = cy - normR * Math.cos(angle);
      if (ti === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    for (let ti = thetaSteps; ti >= 0; ti--) {
      const theta = (ti / thetaSteps) * PI;
      const mirrorPhi = (phiSlice + Math.round(phiSteps / 2)) % (phiSteps + 1);
      const val = data[ti]?.[mirrorPhi] ?? 0;
      const dB = val > 1e-10 ? Math.max(-30, 20 * Math.log10(val)) : -30;
      const normR = ((dB + 30) / 30) * maxR;
      const angle = -theta;
      const px = cx + normR * Math.sin(angle);
      const py = cy - normR * Math.cos(angle);
      ctx.lineTo(px, py);
    }
    ctx.closePath();

    const accentColor = colorScheme === "thermal" ? [255, 100, 40] : colorScheme === "electric" ? [0, 180, 255] : [80, 255, 120];
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, maxR);
    grad.addColorStop(0, `rgba(${accentColor[0]},${accentColor[1]},${accentColor[2]},0.08)`);
    grad.addColorStop(1, `rgba(${accentColor[0]},${accentColor[1]},${accentColor[2]},0.25)`);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = `rgba(${accentColor[0]},${accentColor[1]},${accentColor[2]},0.9)`;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Title
    ctx.fillStyle = "rgba(255,255,255,0.6)";
    ctx.font = "bold 12px 'JetBrains Mono', monospace";
    ctx.textAlign = "left";
    ctx.fillText(title, 12, 20);
  }, [pattern, plane, colorScheme, title]);

  return <canvas ref={canvasRef} style={{ width: "100%", height: "100%", display: "block" }} />;
}

// ─── Heatmap Component ──────────────────────────────────────────────
function HeatmapPlot({ pattern, colorScheme }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !pattern) return;
    const parent = canvas.parentElement;
    const W = parent.clientWidth;
    const H = parent.clientHeight;
    canvas.width = W * window.devicePixelRatio;
    canvas.height = H * window.devicePixelRatio;
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    const ctx = canvas.getContext("2d");
    ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
    ctx.clearRect(0, 0, W, H);

    const { data, thetaSteps, phiSteps } = pattern;
    const margin = { top: 25, right: 40, bottom: 30, left: 40 };
    const plotW = W - margin.left - margin.right;
    const plotH = H - margin.top - margin.bottom;

    const stepT = Math.max(1, Math.floor(thetaSteps / plotH));
    const stepP = Math.max(1, Math.floor(phiSteps / plotW));

    for (let py = 0; py < plotH; py++) {
      const ti = Math.round((py / plotH) * thetaSteps);
      for (let px = 0; px < plotW; px++) {
        const pi = Math.round((px / plotW) * phiSteps);
        const val = data[ti]?.[pi] ?? 0;
        const dB = val > 1e-10 ? Math.max(0, 1 + (20 * Math.log10(val)) / 40) : 0;
        const [r, g, b] = valueToColor(dB, colorScheme);
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(margin.left + px, margin.top + py, 1, 1);
      }
    }

    ctx.fillStyle = "rgba(255,255,255,0.35)";
    ctx.font = "9px 'JetBrains Mono', monospace";
    ctx.textAlign = "center";
    for (let i = 0; i <= 4; i++) {
      const phi = i * 90;
      const x = margin.left + (i / 4) * plotW;
      ctx.fillText(`${phi}°`, x, H - 8);
    }
    ctx.textAlign = "right";
    for (let i = 0; i <= 4; i++) {
      const theta = i * 45;
      const y = margin.top + (i / 4) * plotH;
      ctx.fillText(`${theta}°`, margin.left - 6, y + 3);
    }

    ctx.fillStyle = "rgba(255,255,255,0.45)";
    ctx.font = "bold 10px 'JetBrains Mono', monospace";
    ctx.textAlign = "center";
    ctx.fillText("φ (azimuth)", margin.left + plotW / 2, H - 0);
    ctx.save();
    ctx.translate(10, margin.top + plotH / 2);
    ctx.rotate(-PI / 2);
    ctx.fillText("θ (elevation)", 0, 0);
    ctx.restore();

    ctx.fillStyle = "rgba(255,255,255,0.5)";
    ctx.font = "bold 11px 'JetBrains Mono', monospace";
    ctx.textAlign = "left";
    ctx.fillText("Gain Heatmap (θ vs φ)", margin.left, 15);
  }, [pattern, colorScheme]);

  return <canvas ref={canvasRef} style={{ width: "100%", height: "100%", display: "block" }} />;
}

// ─── Main App ───────────────────────────────────────────────────────
export default function AntennaRadiationVisualizer() {
  const [antennaType, setAntennaType] = useState("dipole");
  const [freq, setFreq] = useState(2.4);
  const [Nx, setNx] = useState(4);
  const [Ny, setNy] = useState(4);
  const [dx, setDx] = useState(0.5);
  const [dy, setDy] = useState(0.5);
  const [steerTheta, setSteerTheta] = useState(0);
  const [steerPhi, setSteerPhi] = useState(0);
  const [colorScheme, setColorScheme] = useState("thermal");
  const [showWireframe, setShowWireframe] = useState(true);
  const [showAxes, setShowAxes] = useState(true);
  const [opacity, setOpacity] = useState(0.85);
  const [activeView, setActiveView] = useState("3d");
  const [computing, setComputing] = useState(false);

  const config = useMemo(
    () => ({
      type: antennaType,
      freq: freq * 1e9,
      Nx,
      Ny,
      dx,
      dy,
      steerTheta,
      steerPhi,
    }),
    [antennaType, freq, Nx, Ny, dx, dy, steerTheta, steerPhi]
  );

  const [pattern, setPattern] = useState(null);
  const [metrics, setMetrics] = useState(null);

  useEffect(() => {
    setComputing(true);
    const timer = setTimeout(() => {
      const p = computePattern(config);
      const m = computeMetrics(config);
      setPattern(p);
      setMetrics(m);
      setComputing(false);
    }, 50);
    return () => clearTimeout(timer);
  }, [config]);

  const antennaTypes = [
    { id: "dipole", label: "Half-Wave Dipole", icon: "⫼" },
    { id: "patch", label: "Microstrip Patch", icon: "▬" },
    { id: "array", label: "Phased Array", icon: "⊞" },
  ];

  const views = [
    { id: "3d", label: "3D Pattern" },
    { id: "polar", label: "Polar Cuts" },
    { id: "heatmap", label: "Heatmap" },
  ];

  return (
    <div style={styles.root}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@300;400;500;600;700&family=Space+Grotesk:wght@300;400;500;600;700&display=swap');
        * { box-sizing: border-box; margin: 0; padding: 0; }
        ::-webkit-scrollbar { width: 5px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.15); border-radius: 10px; }
        input[type="range"] {
          -webkit-appearance: none; width: 100%; height: 4px;
          background: rgba(255,255,255,0.12); border-radius: 4px; outline: none;
        }
        input[type="range"]::-webkit-slider-thumb {
          -webkit-appearance: none; width: 14px; height: 14px;
          background: #ff6633; border-radius: 50%; cursor: pointer;
          box-shadow: 0 0 8px rgba(255,102,51,0.5);
        }
      `}</style>

      {/* Header */}
      <div style={styles.header}>
        <div style={styles.headerLeft}>
          <div style={styles.logoMark}>
            <svg width="28" height="28" viewBox="0 0 28 28">
              <circle cx="14" cy="14" r="3" fill="#ff6633" />
              <circle cx="14" cy="14" r="7" fill="none" stroke="#ff6633" strokeWidth="1.2" opacity="0.6" />
              <circle cx="14" cy="14" r="11" fill="none" stroke="#ff6633" strokeWidth="0.8" opacity="0.3" />
              <line x1="14" y1="0" x2="14" y2="28" stroke="#ff6633" strokeWidth="0.5" opacity="0.3" />
              <line x1="0" y1="14" x2="28" y2="14" stroke="#ff6633" strokeWidth="0.5" opacity="0.3" />
            </svg>
          </div>
          <div>
            <div style={styles.headerTitle}>ANTENNA RADIATION PATTERN</div>
            <div style={styles.headerSub}>Electromagnetic Field Visualization Engine</div>
          </div>
        </div>
        <div style={styles.headerRight}>
          {computing && <div style={styles.computingBadge}>⟳ COMPUTING</div>}
          <div style={styles.freqBadge}>{freq} GHz</div>
        </div>
      </div>

      <div style={styles.body}>
        {/* Sidebar */}
        <div style={styles.sidebar}>
          {/* Antenna Type */}
          <div style={styles.section}>
            <div style={styles.sectionTitle}>ANTENNA TYPE</div>
            <div style={styles.typeGrid}>
              {antennaTypes.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setAntennaType(t.id)}
                  style={{
                    ...styles.typeBtn,
                    ...(antennaType === t.id ? styles.typeBtnActive : {}),
                  }}
                >
                  <span style={styles.typeIcon}>{t.icon}</span>
                  <span style={styles.typeLabel}>{t.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Parameters */}
          <div style={styles.section}>
            <div style={styles.sectionTitle}>PARAMETERS</div>
            <SliderControl label="Frequency" value={freq} min={0.1} max={30} step={0.1} unit="GHz" onChange={setFreq} />
            {antennaType === "array" && (
              <>
                <SliderControl label="Elements X" value={Nx} min={1} max={16} step={1} unit="" onChange={(v) => setNx(Math.round(v))} />
                <SliderControl label="Elements Y" value={Ny} min={1} max={16} step={1} unit="" onChange={(v) => setNy(Math.round(v))} />
                <SliderControl label="Spacing dx" value={dx} min={0.1} max={2} step={0.05} unit="λ" onChange={setDx} />
                <SliderControl label="Spacing dy" value={dy} min={0.1} max={2} step={0.05} unit="λ" onChange={setDy} />
                <SliderControl label="Steer θ" value={steerTheta} min={-60} max={60} step={1} unit="°" onChange={setSteerTheta} />
                <SliderControl label="Steer φ" value={steerPhi} min={-180} max={180} step={1} unit="°" onChange={setSteerPhi} />
              </>
            )}
          </div>

          {/* Rendering */}
          <div style={styles.section}>
            <div style={styles.sectionTitle}>RENDERING</div>
            <div style={styles.colorRow}>
              {["thermal", "electric", "matrix"].map((s) => (
                <button
                  key={s}
                  onClick={() => setColorScheme(s)}
                  style={{
                    ...styles.colorBtn,
                    ...(colorScheme === s ? styles.colorBtnActive : {}),
                  }}
                >
                  {s.charAt(0).toUpperCase() + s.slice(1)}
                </button>
              ))}
            </div>
            <div style={styles.toggleRow}>
              <ToggleSwitch label="Wireframe" checked={showWireframe} onChange={setShowWireframe} />
              <ToggleSwitch label="Axes" checked={showAxes} onChange={setShowAxes} />
            </div>
            <SliderControl label="Opacity" value={opacity} min={0.2} max={1} step={0.05} unit="" onChange={setOpacity} />
          </div>

          {/* Metrics */}
          {metrics && (
            <div style={styles.section}>
              <div style={styles.sectionTitle}>PERFORMANCE METRICS</div>
              <div style={styles.metricsGrid}>
                <MetricCard label="Directivity" value={`${metrics.directivity} dBi`} accent="#ff6633" />
                <MetricCard label="Gain" value={`${metrics.gain} dBi`} accent="#00c8ff" />
                <MetricCard label="Beamwidth" value={`${metrics.beamwidth3dB}°`} accent="#44ff88" />
                <MetricCard label="Wavelength" value={`${metrics.lambda} m`} accent="#ffaa33" />
                <MetricCard label="Sidelobe" value={`${metrics.sidelobeLevel} dB`} accent="#cc66ff" />
                <MetricCard label="Efficiency" value={metrics.efficiency} accent="#66ffcc" />
              </div>
            </div>
          )}
        </div>

        {/* Main View */}
        <div style={styles.main}>
          <div style={styles.viewTabs}>
            {views.map((v) => (
              <button
                key={v.id}
                onClick={() => setActiveView(v.id)}
                style={{
                  ...styles.viewTab,
                  ...(activeView === v.id ? styles.viewTabActive : {}),
                }}
              >
                {v.label}
              </button>
            ))}
          </div>

          <div style={styles.viewport}>
            {activeView === "3d" && pattern && (
              <Renderer3D
                pattern={pattern}
                colorScheme={colorScheme}
                showWireframe={showWireframe}
                showAxes={showAxes}
                opacity={opacity}
              />
            )}
            {activeView === "polar" && pattern && (
              <div style={styles.polarGrid}>
                <div style={styles.polarCell}>
                  <PolarPlot pattern={pattern} plane="E" colorScheme={colorScheme} title="E-Plane (φ=0°)" />
                </div>
                <div style={styles.polarCell}>
                  <PolarPlot pattern={pattern} plane="H" colorScheme={colorScheme} title="H-Plane (φ=90°)" />
                </div>
              </div>
            )}
            {activeView === "heatmap" && pattern && (
              <HeatmapPlot pattern={pattern} colorScheme={colorScheme} />
            )}
            <div style={styles.viewportHint}>
              {activeView === "3d" ? "Click & drag to rotate · Scroll to zoom" : ""}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Sub-Components ─────────────────────────────────────────────────
function SliderControl({ label, value, min, max, step, unit, onChange }) {
  return (
    <div style={styles.sliderGroup}>
      <div style={styles.sliderHeader}>
        <span style={styles.sliderLabel}>{label}</span>
        <span style={styles.sliderValue}>
          {typeof value === "number" ? (Number.isInteger(step) ? value : value.toFixed(2)) : value}
          {unit && <span style={styles.sliderUnit}> {unit}</span>}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
    </div>
  );
}

function ToggleSwitch({ label, checked, onChange }) {
  return (
    <label style={styles.toggle}>
      <span style={styles.toggleLabel}>{label}</span>
      <div
        onClick={() => onChange(!checked)}
        style={{
          ...styles.toggleTrack,
          background: checked ? "#ff6633" : "rgba(255,255,255,0.1)",
        }}
      >
        <div
          style={{
            ...styles.toggleKnob,
            transform: checked ? "translateX(16px)" : "translateX(0)",
          }}
        />
      </div>
    </label>
  );
}

function MetricCard({ label, value, accent }) {
  return (
    <div style={styles.metricCard}>
      <div style={{ ...styles.metricValue, color: accent }}>{value}</div>
      <div style={styles.metricLabel}>{label}</div>
    </div>
  );
}

// ─── Styles ─────────────────────────────────────────────────────────
const styles = {
  root: {
    width: "100%",
    height: "100vh",
    background: "#0a0a0f",
    color: "#e0e0e6",
    fontFamily: "'JetBrains Mono', monospace",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  },
  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "12px 20px",
    borderBottom: "1px solid rgba(255,255,255,0.06)",
    background: "linear-gradient(180deg, rgba(255,102,51,0.03) 0%, transparent 100%)",
    flexShrink: 0,
  },
  headerLeft: { display: "flex", alignItems: "center", gap: "12px" },
  logoMark: { width: 28, height: 28 },
  headerTitle: {
    fontSize: "13px",
    fontWeight: 700,
    letterSpacing: "3px",
    color: "#ff6633",
  },
  headerSub: {
    fontSize: "9px",
    fontWeight: 400,
    letterSpacing: "2px",
    color: "rgba(255,255,255,0.35)",
    marginTop: 1,
  },
  headerRight: { display: "flex", alignItems: "center", gap: "10px" },
  computingBadge: {
    fontSize: "9px",
    padding: "3px 10px",
    borderRadius: "20px",
    background: "rgba(255,102,51,0.15)",
    color: "#ff6633",
    letterSpacing: "1.5px",
    animation: "pulse 1s infinite",
  },
  freqBadge: {
    fontSize: "11px",
    padding: "4px 12px",
    borderRadius: "4px",
    background: "rgba(255,255,255,0.05)",
    border: "1px solid rgba(255,255,255,0.08)",
    fontWeight: 600,
    color: "rgba(255,255,255,0.5)",
  },
  body: {
    display: "flex",
    flex: 1,
    overflow: "hidden",
  },
  sidebar: {
    width: "280px",
    flexShrink: 0,
    borderRight: "1px solid rgba(255,255,255,0.06)",
    overflowY: "auto",
    padding: "16px",
    display: "flex",
    flexDirection: "column",
    gap: "4px",
  },
  section: {
    marginBottom: "12px",
  },
  sectionTitle: {
    fontSize: "9px",
    fontWeight: 600,
    letterSpacing: "2.5px",
    color: "rgba(255,255,255,0.3)",
    marginBottom: "10px",
    paddingBottom: "6px",
    borderBottom: "1px solid rgba(255,255,255,0.04)",
  },
  typeGrid: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
  },
  typeBtn: {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    padding: "10px 12px",
    background: "rgba(255,255,255,0.03)",
    border: "1px solid rgba(255,255,255,0.06)",
    borderRadius: "6px",
    color: "rgba(255,255,255,0.5)",
    cursor: "pointer",
    fontSize: "11px",
    fontFamily: "'JetBrains Mono', monospace",
    transition: "all 0.2s",
  },
  typeBtnActive: {
    background: "rgba(255,102,51,0.1)",
    borderColor: "rgba(255,102,51,0.4)",
    color: "#ff6633",
    boxShadow: "0 0 20px rgba(255,102,51,0.08)",
  },
  typeIcon: { fontSize: "16px", width: "22px", textAlign: "center" },
  typeLabel: { fontWeight: 500 },
  sliderGroup: { marginBottom: "12px" },
  sliderHeader: {
    display: "flex",
    justifyContent: "space-between",
    marginBottom: "6px",
  },
  sliderLabel: { fontSize: "10px", color: "rgba(255,255,255,0.4)", fontWeight: 500 },
  sliderValue: { fontSize: "10px", color: "rgba(255,255,255,0.7)", fontWeight: 600 },
  sliderUnit: { color: "rgba(255,255,255,0.3)", fontWeight: 400 },
  colorRow: { display: "flex", gap: "6px", marginBottom: "12px" },
  colorBtn: {
    flex: 1,
    padding: "6px 0",
    background: "rgba(255,255,255,0.03)",
    border: "1px solid rgba(255,255,255,0.06)",
    borderRadius: "4px",
    color: "rgba(255,255,255,0.4)",
    cursor: "pointer",
    fontSize: "9px",
    fontFamily: "'JetBrains Mono', monospace",
    fontWeight: 500,
    letterSpacing: "0.5px",
  },
  colorBtnActive: {
    background: "rgba(255,102,51,0.12)",
    borderColor: "rgba(255,102,51,0.35)",
    color: "#ff6633",
  },
  toggleRow: { display: "flex", gap: "16px", marginBottom: "10px" },
  toggle: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    cursor: "pointer",
  },
  toggleLabel: { fontSize: "10px", color: "rgba(255,255,255,0.4)" },
  toggleTrack: {
    width: "32px",
    height: "16px",
    borderRadius: "8px",
    padding: "2px",
    transition: "background 0.2s",
    cursor: "pointer",
  },
  toggleKnob: {
    width: "12px",
    height: "12px",
    borderRadius: "50%",
    background: "#fff",
    transition: "transform 0.2s",
    boxShadow: "0 1px 4px rgba(0,0,0,0.3)",
  },
  metricsGrid: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: "6px",
  },
  metricCard: {
    padding: "10px",
    background: "rgba(255,255,255,0.02)",
    border: "1px solid rgba(255,255,255,0.04)",
    borderRadius: "6px",
    textAlign: "center",
  },
  metricValue: {
    fontSize: "13px",
    fontWeight: 700,
    marginBottom: "3px",
  },
  metricLabel: {
    fontSize: "8px",
    color: "rgba(255,255,255,0.3)",
    letterSpacing: "1px",
    fontWeight: 500,
    textTransform: "uppercase",
  },
  main: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  },
  viewTabs: {
    display: "flex",
    gap: "0",
    borderBottom: "1px solid rgba(255,255,255,0.06)",
    flexShrink: 0,
  },
  viewTab: {
    padding: "10px 20px",
    background: "transparent",
    border: "none",
    borderBottom: "2px solid transparent",
    color: "rgba(255,255,255,0.35)",
    cursor: "pointer",
    fontSize: "10px",
    fontFamily: "'JetBrains Mono', monospace",
    fontWeight: 600,
    letterSpacing: "1.5px",
    transition: "all 0.2s",
  },
  viewTabActive: {
    color: "#ff6633",
    borderBottomColor: "#ff6633",
    background: "rgba(255,102,51,0.04)",
  },
  viewport: {
    flex: 1,
    position: "relative",
    overflow: "hidden",
    background: "radial-gradient(ellipse at center, rgba(255,102,51,0.02) 0%, transparent 70%)",
  },
  viewportHint: {
    position: "absolute",
    bottom: "12px",
    left: "50%",
    transform: "translateX(-50%)",
    fontSize: "9px",
    color: "rgba(255,255,255,0.2)",
    letterSpacing: "1px",
    pointerEvents: "none",
  },
  polarGrid: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    width: "100%",
    height: "100%",
  },
  polarCell: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "10px",
    overflow: "hidden",
  },
};
