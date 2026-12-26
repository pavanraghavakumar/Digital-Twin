/** Keep software WebGL usable without changing the simulation, inputs or timeline. */
export function renderContext(canvas:HTMLCanvasElement){
  const attributes:WebGLContextAttributes={alpha:false,powerPreference:'high-performance'};
  const preferred=canvas.getContext('webgl2',{...attributes,antialias:true,failIfMajorPerformanceCaveat:true});
  const gl=preferred??canvas.getContext('webgl2',{...attributes,antialias:false});
  if(!gl)return null;
  // Some Windows software drivers still accept the high-performance request.
  // Use this hint locally only. Do not retain or transmit device identifiers.
  const ext=gl.getExtension('WEBGL_debug_renderer_info');
  const light=!preferred || !!ext && /swiftshader|llvmpipe|softpipe|software|basic render|warp\b/i.test(
    gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
  return {gl,light};
}
