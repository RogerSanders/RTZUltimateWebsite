/* Shared presentation-only renderer for both DOSBox cores. No guest/timing hooks.
 * CRT spot/scanline/mask equations adapted from DOSBox Staging's MIT-licensed
 * resources/shaders/crt/vga-1080p.glsl, copyright 2020-2026 DOSBox Staging Team.
 * See runtime-port/DISPLAY.md and licenses/DOSBox-Staging-shader-MIT.txt.
 */
(function(root) {
  "use strict";
  const modes = new Set(["pixelated", "smooth", "scanlines"]);
  const renderers = new WeakMap();
  const vertexSource = `
    attribute vec2 position;
    varying highp vec2 uv;
    void main() { gl_Position=vec4(position,0.0,1.0); uv=vec2(position.x+1.0,1.0-position.y)*0.5; }
  `;
  const fragmentSource = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
    #else
    precision mediump float;
    #endif
    varying highp vec2 uv;
    uniform sampler2D image;
    uniform vec2 sourceSize;
    uniform float crtStrength;
    float weight(float d) { d=min(abs(d),1.0); d=1.0-d*d; return d*d; }
    vec4 linearSample(vec2 p) { return pow(texture2D(image,p),vec4(2.4)); }
    void main() {
      vec4 plain=texture2D(image,uv);
      if(crtStrength<=0.0) { gl_FragColor=vec4(plain.rgb,1.0); return; }
      vec2 point=uv*sourceSize;
      vec2 center=floor(point)+0.5;
      vec2 delta=point-center;
      vec2 neighbor=vec2(delta.x>0.0?1.0:-1.0,delta.y>0.0?1.0:-1.0);
      vec2 texel=1.0/sourceSize;
      vec2 tc=center*texel;
      float hx=weight(delta.x/0.85), nx=weight((1.0-abs(delta.x))/0.85);
      float vy=weight(delta.y/0.80), ny=weight((1.0-abs(delta.y))/0.80);
      vec4 color=linearSample(tc)*hx*vy
        +linearSample(tc+vec2(neighbor.x*texel.x,0.0))*nx*vy
        +linearSample(tc+vec2(0.0,neighbor.y*texel.y))*hx*ny
        +linearSample(tc+neighbor*texel)*nx*ny;
      float luma=dot(color.rgb,vec3(0.2126,0.7152,0.0722));
      float odd=floor(mod(gl_FragCoord.y,2.0));
      color.rgb*=clamp(odd+mix(0.15,0.20,luma),0.0,1.0);
      color.rgb*=mix(4.80,1.40,odd);
      float magnitude=length(color);
      color.rgb=pow(color.rgb+vec3(0.0000001),vec3(mix(1.20,1.03,odd)));
      color=normalize(color)*magnitude;
      float checker=mod(floor(gl_FragCoord.x)+floor(gl_FragCoord.y),2.0);
      color.rgb*=mix(vec3(1.0,0.9,1.0),vec3(0.9,1.0,0.9),checker);
      vec3 crt=clamp(pow(color.rgb,vec3(1.0/2.62)),0.0,1.0);
      gl_FragColor=vec4(mix(plain.rgb,crt,crtStrength),1.0);
    }
  `;
  function notify(canvas, text) {
    canvas.dispatchEvent(new CustomEvent("rtz-render-status", {bubbles:true,detail:text}));
  }
  function setMode(canvas, value) {
    const mode=modes.has(value)?value:"pixelated";
    canvas.dataset.rtzFilter=mode;
    canvas.style.imageRendering=mode==="smooth"?"auto":"pixelated";
    const renderer=renderers.get(canvas);
    if(renderer) renderer.refresh();
  }
  function fallback(canvas) {
    const refresh=()=>notify(canvas,canvas.dataset.rtzFilter==="scanlines"
      ?"Scanlines require WebGL; showing pixelated output instead.":"");
    renderers.set(canvas,{refresh}); refresh();
  }
  function webGl(canvas, ci, store, aspect) {
    const gl=store.gl || canvas.getContext("webgl",{alpha:false,antialias:false});
    if(!gl) throw new Error("WebGL is unavailable");
    store.gl=gl;
    let program,texture,buffer,sampler,size,strength,position;
    let frameWidth=0,frameHeight=0,lastFrame=null,format=gl.RGB;
    let pending=null,disposed=false,lost=false,crtAvailable=true;
    function shader(type,source) {
      const result=gl.createShader(type);
      gl.shaderSource(result,source); gl.compileShader(result);
      if(!gl.getShaderParameter(result,gl.COMPILE_STATUS)) {
        const detail=gl.getShaderInfoLog(result); gl.deleteShader(result); throw new Error(detail);
      }
      return result;
    }
    function makeProgram(fragmentText) {
      let vertex,fragment,result;
      try {
        vertex=shader(gl.VERTEX_SHADER,vertexSource); fragment=shader(gl.FRAGMENT_SHADER,fragmentText);
        result=gl.createProgram(); gl.attachShader(result,vertex); gl.attachShader(result,fragment);
        gl.linkProgram(result);
        if(!gl.getProgramParameter(result,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(result));
        return result;
      } catch(error) { if(result) gl.deleteProgram(result); throw error; }
      finally { if(vertex) gl.deleteShader(vertex); if(fragment) gl.deleteShader(fragment); }
    }
    function init() {
      crtAvailable=true;
      try { program=makeProgram(fragmentSource); }
      catch(error) {
        // A canvas with a GL context cannot subsequently become a 2D canvas.
        // Recover inside GL instead of attempting that impossible fallback.
        crtAvailable=false;
        program=makeProgram('precision mediump float; varying highp vec2 uv; uniform sampler2D image;'+
          'void main(){gl_FragColor=vec4(texture2D(image,uv).rgb,1.0);}');
      }
      gl.useProgram(program);
      position=gl.getAttribLocation(program,"position");
      buffer=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),gl.STATIC_DRAW);
      gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position,2,gl.FLOAT,false,0,0);
      texture=gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,texture);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
      sampler=gl.getUniformLocation(program,"image"); size=gl.getUniformLocation(program,"sourceSize");
      strength=gl.getUniformLocation(program,"crtStrength"); gl.uniform1i(sampler,0);
    }
    function schedule() {
      if(!disposed && !lost && pending===null) pending=root.requestAnimationFrame(draw);
    }
    function layout() {
      if(!frameWidth || !frameHeight) return;
      const rect=canvas.parentElement.getBoundingClientRect();
      if(!(rect.width>0 && rect.height>0)) return;
      const ratio=aspect===65535?rect.width/rect.height:aspect || frameWidth/frameHeight;
      const width=Math.min(rect.width,rect.height*ratio),height=width/ratio;
      Object.assign(canvas.style,{position:"relative",left:(rect.width-width)/2+"px",
        top:(rect.height-height)/2+"px",width:width+"px",height:height+"px"});
      let outputWidth=frameWidth,outputHeight=frameHeight;
      if(crtAvailable && canvas.dataset.rtzFilter==="scanlines") {
        outputWidth=Math.max(1,Math.round(width*(root.devicePixelRatio || 1)));
        outputHeight=Math.max(1,Math.round(height*(root.devicePixelRatio || 1)));
        const max=gl.getParameter(gl.MAX_VIEWPORT_DIMS);
        const scale=Math.min(1,max[0]/outputWidth,max[1]/outputHeight,
          Math.sqrt(8388608/(outputWidth*outputHeight)));
        outputWidth=Math.max(1,Math.floor(outputWidth*scale));
        outputHeight=Math.max(1,Math.floor(outputHeight*scale));
      }
      if(canvas.width!==outputWidth) canvas.width=outputWidth;
      if(canvas.height!==outputHeight) canvas.height=outputHeight;
      gl.viewport(0,0,canvas.width,canvas.height);
    }
    function draw() {
      pending=null;
      if(disposed || lost || !lastFrame) return;
      gl.useProgram(program); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,texture);
      const smooth=canvas.dataset.rtzFilter==="smooth";
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,smooth?gl.LINEAR:gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,smooth?gl.LINEAR:gl.NEAREST);
      gl.texImage2D(gl.TEXTURE_2D,0,format,frameWidth,frameHeight,0,format,gl.UNSIGNED_BYTE,lastFrame);
      gl.uniform2f(size,frameWidth,frameHeight);
      // Fade the fine CRT pattern out when there are too few display pixels.
      const scale=Math.max(0,Math.min(1,(canvas.height/frameHeight-0.9)/0.6));
      gl.uniform1f(strength,crtAvailable && canvas.dataset.rtzFilter==="scanlines"?scale*scale*(3-2*scale):0);
      gl.drawArrays(gl.TRIANGLES,0,6);
    }
    function refresh() {
      if(disposed || lost) return;
      layout(); schedule(); notify(canvas,!crtAvailable && canvas.dataset.rtzFilter==="scanlines"
        ?"CRT shader unsupported on this device; showing pixelated output instead.":"");
    }
    function resizeFrame(width,height) {
      frameWidth=width; frameHeight=height; lastFrame=null; refresh();
    }
    function contextLost(event) {
      event.preventDefault(); lost=true;
      if(pending!==null) root.cancelAnimationFrame(pending);
      pending=null; notify(canvas,"Graphics context lost; waiting for the browser to restore it.");
    }
    function contextRestored() { lost=false; init(); refresh(); }
    init();
    renderers.set(canvas,{refresh});
    ci.events().onFrameSize(resizeFrame);
    ci.events().onFrame((rgb,rgba)=>{
      if(rgb==null && rgba==null) return;
      lastFrame=rgb || rgba; format=rgb?gl.RGB:gl.RGBA; schedule();
    });
    resizeFrame(ci.width(),ci.height());
    const observer=new ResizeObserver(refresh); observer.observe(canvas.parentElement);
    root.addEventListener("resize",refresh);
    canvas.addEventListener("webglcontextlost",contextLost);
    canvas.addEventListener("webglcontextrestored",contextRestored);
    return ()=>{
      disposed=true;
      if(pending!==null) root.cancelAnimationFrame(pending);
      observer.disconnect(); root.removeEventListener("resize",refresh);
      canvas.removeEventListener("webglcontextlost",contextLost);
      canvas.removeEventListener("webglcontextrestored",contextRestored);
      ci.events().onFrameSize(()=>{}); ci.events().onFrame(()=>{});
      renderers.delete(canvas); lastFrame=null; store.gl=null;
      if(!lost) { gl.deleteTexture(texture); gl.deleteBuffer(buffer); gl.deleteProgram(program); }
    };
  }
  root.RTZ_DOSRender={setMode,fallback,webGl};
})(globalThis);
