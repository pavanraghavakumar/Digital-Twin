import {describe,expect,it,vi} from 'vitest';
import {renderContext} from './render-context';

describe('local 3D rendering profile',()=>{
  const adapter=(name:string|null)=>({
    getExtension:()=>name===null?null:{UNMASKED_RENDERER_WEBGL:1},
    getParameter:vi.fn(()=>name),
  });
  const canvas=(getContext:unknown)=>({getContext} as HTMLCanvasElement);

  it('uses the standard renderer when informative and still detects a masked software device',()=>{
    const gl={...adapter('llvmpipe'),RENDERER:2,getExtension:vi.fn(()=>({UNMASKED_RENDERER_WEBGL:1}))};
    expect(renderContext(canvas(()=>gl))?.light).toBe(true);
    expect(gl.getExtension).not.toHaveBeenCalled();
    gl.getParameter.mockReturnValueOnce('WebKit WebGL');
    expect(renderContext(canvas(()=>gl))?.light).toBe(true);
    expect(gl.getExtension).toHaveBeenCalledWith('WEBGL_debug_renderer_info');
  });

  it('preserves full detail when accelerated WebGL is available, including private browsers',()=>{
    for(const name of ['Hardware graphics',null]){
      const gl=adapter(name),getContext=vi.fn(()=>gl);
      expect(renderContext(canvas(getContext))).toEqual({gl,light:false});
      expect(getContext).toHaveBeenCalledTimes(1);
      if(!name)expect(gl.getParameter).not.toHaveBeenCalled();
    }
  });

  it('keeps the WebGL scene but limits shading on a software adapter',()=>{
    for(const name of ['ANGLE (SwiftShader Device)','llvmpipe','Microsoft Basic Render Driver']){
      const gl=adapter(name);
      expect(renderContext(canvas(()=>gl))).toEqual({gl,light:true});
    }
  });

  it('tries a less expensive context before returning control to the software fallback',()=>{
    const gl=adapter(null);
    const getContext=vi.fn().mockReturnValueOnce(null).mockReturnValueOnce(gl);
    expect(renderContext(canvas(getContext))).toEqual({gl,light:true});
    expect(getContext).toHaveBeenNthCalledWith(1,'webgl2',expect.objectContaining({failIfMajorPerformanceCaveat:true}));
    expect(getContext).toHaveBeenNthCalledWith(2,'webgl2',expect.objectContaining({antialias:false}));
    expect(renderContext(canvas(()=>null))).toBeNull();
  });
});
