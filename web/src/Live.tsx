/** The front door: moving pastel silk, drawn live by the graphics chip, and the one idea of the product in front of it. */
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Footprints, Globe, Mail, MessageCircle, MessageSquareText, Phone, type LucideIcon } from 'lucide-react'
import { isDark } from './theme'

const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'
const FRAG = `precision highp float;uniform vec2 r;uniform float t,d;uniform vec2 m;
float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
float field(vec2 p,out vec2 q){for(float i=1.;i<6.;i++){p.x+=.62/i*sin(i*1.45*p.y+t*.9+i*1.7);p.y+=.55/i*cos(i*1.3*p.x-t*.7+i*2.3);}q=p;return sin(p.x*1.1+p.y*1.5);}
void main(){vec2 u=gl_FragCoord.xy/r,p=(gl_FragCoord.xy-.5*r)/min(r.x,r.y)*1.5;p+=(m-.5)*.26;p=mat2(.88,-.47,.47,.88)*p;
vec2 q,k;float e=.012,f=field(p,q),fx=field(p+vec2(e,0.),k)-f,fy=field(p+vec2(0.,e),k)-f;
vec3 n=normalize(vec3(-fx/e*.34,-fy/e*.34,1.));vec3 l=normalize(vec3(-.45,.62,.72));
float di=clamp(dot(n,l),0.,1.),sp=pow(clamp(dot(reflect(-l,n),vec3(0.,0.,1.)),0.,1.),26.);
float a=.5+.5*sin(q.x*1.15+.4),b=.5+.5*sin(q.y*1.05+q.x*.4+2.1),c=.5+.5*sin(q.x*.75-q.y*1.05+4.2);
vec3 peach=vec3(1.,.80,.69),pink=vec3(1.,.73,.85),lilac=vec3(.79,.75,1.),sky=vec3(.66,.85,1.),mint=vec3(.70,.95,.84),butter=vec3(1.,.93,.70);
vec3 x=mix(mix(sky,lilac,a),mix(pink,peach,b),smoothstep(.12,.88,c));x=mix(x,mint,smoothstep(.6,1.,1.-a)*smoothstep(.45,.9,b)*.85);x=mix(x,butter,smoothstep(.66,1.,a)*smoothstep(.5,1.,c)*.75);
vec3 deep=mix(x,x*x*vec3(.97,.93,1.03),.5);vec3 day=mix(deep,mix(x,vec3(1.),.45),smoothstep(.30,.98,di))+sp*.26;
vec3 ink=mix(vec3(.36,.32,.62),vec3(.86,.50,.52),smoothstep(.25,.95,c));
vec3 night=vec3(.012,.012,.016)+ink*.34*pow(di,5.)+mix(ink,vec3(1.),.6)*sp*.46;
vec3 o=mix(day,night,d);o+=(h(gl_FragCoord.xy+fract(t))-.5)*.022;gl_FragColor=vec4(o,1.);}`
export function Silk() {
  const box = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = box.current!, gl = c.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' }); if (!gl) return // The still colours under it stay.
    const part = (k: number, s: string) => { const x = gl.createShader(k)!; gl.shaderSource(x, s); gl.compileShader(x); return x }, p = gl.createProgram()!
    gl.attachShader(p, part(gl.VERTEX_SHADER, VERT)); gl.attachShader(p, part(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return
    gl.useProgram(p); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.bindAttribLocation(p, 0, 'a'); const a = gl.getAttribLocation(p, 'a'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0)
    const at = Object.fromEntries(['r', 't', 'd', 'm'].map((x) => [x, gl.getUniformLocation(p, x)])), still = matchMedia('(prefers-reduced-motion: reduce)'), to = [.5, .5], now = [.5, .5]; let id = 0, dark = isDark() ? 1 : 0, last = 0, clock = 14, stop = false
    // Silk has no fine detail, so it is drawn small and stretched. That keeps an office computer cool.
    const size = () => { const k = Math.min(1, 900 / Math.max(innerWidth, innerHeight)); c.width = Math.max(2, Math.round(innerWidth * k)); c.height = Math.max(2, Math.round(innerHeight * k)); gl.viewport(0, 0, c.width, c.height); if (still.matches) requestAnimationFrame(draw) }
    const draw = (ms: number) => {
      if (stop) return; cancelAnimationFrame(id); if (!still.matches && !document.hidden) id = requestAnimationFrame(draw); if (ms - last < 30 && !still.matches) return
      const dt = Math.min(.05, (ms - last) / 1000); last = ms; if (!still.matches) clock += dt * .17; const goal = isDark() ? 1 : 0; dark = still.matches ? goal : dark + (goal - dark) * .12; for (const i of [0, 1]) now[i] += (to[i] - now[i]) * .045
      gl.uniform2f(at.r, c.width, c.height); gl.uniform1f(at.t, clock); gl.uniform1f(at.d, dark); gl.uniform2f(at.m, now[0], now[1]); gl.drawArrays(gl.TRIANGLES, 0, 3); c.dataset.on = ''
    }
    const move = (e: PointerEvent) => { to[0] = e.clientX / innerWidth; to[1] = 1 - e.clientY / innerHeight }, wake = () => { if (!document.hidden) id = requestAnimationFrame(draw) }, seen = new MutationObserver(wake)
    size(); id = requestAnimationFrame(draw); addEventListener('resize', size); addEventListener('pointermove', move); document.addEventListener('visibilitychange', wake); seen.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => { stop = true; cancelAnimationFrame(id); seen.disconnect(); removeEventListener('resize', size); removeEventListener('pointermove', move); document.removeEventListener('visibilitychange', wake) }
  }, [])
  return <div className="silk" aria-hidden><canvas ref={box} /></div>
}
const WAYS: [LucideIcon, string, number][] = [[Phone, 'Call', 150], [MessageCircle, 'WhatsApp', 145], [Mail, 'Email', 28], [Globe, 'Web chat', 240], [MessageSquareText, 'SMS', 290], [Footprints, 'Walk-in', 70]]
/** Six ways in, one record. Each thread carries light into the ring. */
export function Threads() {
  return <div className="threads" aria-hidden><svg viewBox="0 0 560 260" preserveAspectRatio="none">{WAYS.map(([, l], i) => { const y = 22 + i * 43.2, d = `M118 ${y}C260 ${y} 270 130 432 130`; return <g key={l}><path d={d} /><path className="light" d={d} pathLength="100" style={{ '--i': i } as CSSProperties} /></g> })}</svg>
    {WAYS.map(([I, l, h], i) => <span key={l} className="way" style={{ top: `${((22 + i * 43.2) / 260) * 100}%`, '--ch': h, '--i': i } as CSSProperties}><i><I size={15} /></i>{l}</span>)}
    <div className="whole"><svg viewBox="0 0 100 100"><circle className="track" cx="50" cy="50" r="38" /><circle className="arc" cx="50" cy="50" r="38" pathLength="100" /></svg><b>One<br />record</b></div></div>
}
/** The real time in India, in the product's own dotted numerals. */
export function Clock() {
  const say = () => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()), [t, set] = useState(say)
  useEffect(() => { const i = setInterval(() => set(say()), 5000); return () => clearInterval(i) }, [])
  const [h, m] = t.split(':'); return <time className="dots-clock">{h}<i>:</i>{m}</time>
}
