import { useEffect, useRef, useState } from 'react';
import { tradingEventBus } from '../engines/tradingEventBus';
import { tradingAudioEngine, type RenderQualityMode } from '../engines/tradingAudioEngine';

interface TradingWebGLLayerProps {
  momentumPct: number;
  volatilityPct: number;
  liquidityDepthKsh: number;
  webglAmplitude: number;
  webglFrequency: number;
  symbol: string;
}

const VERTEX_SHADER = `
  attribute vec2 a_position;
  varying vec2 v_uv;
  void main() {
    v_uv = a_position * 0.5 + 0.5;
    gl_Position = vec4(a_position, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER = `
  precision mediump float;
  varying vec2 v_uv;
  uniform float u_time;
  uniform float u_amplitude;
  uniform float u_frequency;
  uniform float u_momentum;
  uniform float u_liquidity;
  uniform float u_pulse;
  uniform float u_pulseSide;

  void main() {
    vec2 uv = v_uv;

    // Subtle dark institutional canvas base (transparent blend)
    float wave1 = sin(uv.x * u_frequency * 4.5 + u_time * 1.15) * u_amplitude * 0.08;
    float wave2 = cos(uv.x * (u_frequency * 2.7) - u_time * 0.85) * u_amplitude * 0.05;
    float ribbonDist = abs((uv.y - 0.52) - (wave1 + wave2));
    float ribbonGlow = smoothstep(0.14, 0.0, ribbonDist) * 0.18;

    // Liquidity depth horizon wave
    float liqWave = sin(uv.x * 7.5 - u_time * 1.5) * 0.025 * u_liquidity;
    float liqDist = abs((uv.y - 0.24) - liqWave);
    float liqGlow = smoothstep(0.08, 0.0, liqDist) * 0.12 * u_liquidity;

    // Trade execution radial shockwave
    float distCenter = distance(uv, vec2(0.5, 0.58));
    float ringRadius = (1.0 - u_pulse) * 0.72;
    float ring = smoothstep(0.08, 0.0, abs(distCenter - ringRadius)) * u_pulse * 0.28;

    vec3 bullCol = vec3(0.06, 0.72, 0.51); // Emerald
    vec3 bearCol = vec3(0.95, 0.25, 0.37); // Rose
    vec3 goldCol = vec3(0.96, 0.62, 0.04); // Amber

    vec3 trendCol = u_momentum >= 0.0 ? bullCol : bearCol;
    vec3 pulseCol = u_pulseSide > 0.2 ? bullCol : (u_pulseSide < -0.2 ? bearCol : goldCol);

    vec3 color = trendCol * ribbonGlow + goldCol * liqGlow + pulseCol * ring;
    float alpha = clamp(ribbonGlow + liqGlow + ring, 0.0, 0.42);
    gl_FragColor = vec4(color, alpha);
  }
`;

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export function TradingWebGLLayer({
  momentumPct,
  volatilityPct,
  liquidityDepthKsh,
  webglAmplitude,
  webglFrequency,
  symbol,
}: TradingWebGLLayerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [settings, setSettings] = useState(() => tradingAudioEngine.getSettings());
  const paramsRef = useRef({
    momentumPct,
    volatilityPct,
    liquidityDepthKsh,
    webglAmplitude,
    webglFrequency,
    pulse: 0,
    pulseSide: 0,
  });

  useEffect(() => {
    paramsRef.current.momentumPct = momentumPct;
    paramsRef.current.volatilityPct = volatilityPct;
    paramsRef.current.liquidityDepthKsh = liquidityDepthKsh;
    paramsRef.current.webglAmplitude = webglAmplitude;
    paramsRef.current.webglFrequency = webglFrequency;
  }, [momentumPct, volatilityPct, liquidityDepthKsh, webglAmplitude, webglFrequency]);

  useEffect(() => {
    return tradingAudioEngine.subscribe(setSettings);
  }, []);

  useEffect(() => {
    return tradingEventBus.subscribe((ev) => {
      if (ev.symbol && ev.symbol !== symbol && ev.symbol !== 'KSH') return;
      if (ev.topic === 'trade.executed' || ev.topic === 'trade.completed') {
        const side = ev.payload?.side;
        paramsRef.current.pulse = 1;
        paramsRef.current.pulseSide = side === 'sell' ? -1 : side === 'buy' ? 1 : 0;
      } else if (ev.topic === 'liquidity.updated' || ev.topic === 'price.updated') {
        paramsRef.current.pulse = Math.max(paramsRef.current.pulse, 0.75);
        paramsRef.current.pulseSide = 0;
      }
    });
  }, [symbol]);

  useEffect(() => {
    if (!settings.webglEnabled) return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext('webgl', {
      alpha: true,
      antialias: false,
      powerPreference: 'high-performance',
      premultipliedAlpha: true,
    });

    if (!gl) return;

    const vert = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const frag = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vert || !frag) return;

    const program = gl.createProgram();
    if (!program) return;
    gl.attachShader(program, vert);
    gl.attachShader(program, frag);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;

    gl.useProgram(program);

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );

    const posLoc = gl.getAttribLocation(program, 'a_position');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const uTime = gl.getUniformLocation(program, 'u_time');
    const uAmp = gl.getUniformLocation(program, 'u_amplitude');
    const uFreq = gl.getUniformLocation(program, 'u_frequency');
    const uMom = gl.getUniformLocation(program, 'u_momentum');
    const uLiq = gl.getUniformLocation(program, 'u_liquidity');
    const uPulse = gl.getUniformLocation(program, 'u_pulse');
    const uPulseSide = gl.getUniformLocation(program, 'u_pulseSide');

    let adaptiveQuality: Exclude<RenderQualityMode, 'auto'> =
      settings.renderQuality === 'auto' ? 'high' : settings.renderQuality;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dprCap =
        adaptiveQuality === 'high' ? 1.5 : adaptiveQuality === 'medium' ? 1.0 : 0.7;
      const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
      const w = Math.max(1, Math.floor(parent.clientWidth * dpr));
      const h = Math.max(1, Math.floor(parent.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
    };

    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    let rafId = 0;
    let lastFrameMs = performance.now();
    let slowFrames = 0;
    const startMs = lastFrameMs;

    const render = (nowMs: number) => {
      const dt = nowMs - lastFrameMs;
      lastFrameMs = nowMs;

      // Auto-adapt rendering resolution if device drops below ~35 FPS
      if (settings.renderQuality === 'auto') {
        if (dt > 32) {
          slowFrames += 1;
          if (slowFrames > 15 && adaptiveQuality !== 'low') {
            adaptiveQuality = adaptiveQuality === 'high' ? 'medium' : 'low';
            slowFrames = 0;
            resize();
          }
        } else {
          slowFrames = Math.max(0, slowFrames - 1);
        }
      }

      const p = paramsRef.current;
      p.pulse = Math.max(0, p.pulse - Math.min(0.05, (dt / 1000) * 1.45));

      const elapsed = (nowMs - startMs) / 1000;
      const liqNorm = Math.min(1, Math.max(0.15, p.liquidityDepthKsh / 500_000));

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(uTime, elapsed);
      gl.uniform1f(uAmp, p.webglAmplitude);
      gl.uniform1f(uFreq, p.webglFrequency);
      gl.uniform1f(uMom, p.momentumPct);
      gl.uniform1f(uLiq, liqNorm);
      gl.uniform1f(uPulse, p.pulse);
      gl.uniform1f(uPulseSide, p.pulseSide);

      gl.drawArrays(gl.TRIANGLES, 0, 6);
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.deleteShader(vert);
      gl.deleteShader(frag);
    };
  }, [settings.webglEnabled, settings.renderQuality]);

  if (!settings.webglEnabled) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 w-full h-full z-0 opacity-85"
    />
  );
}
