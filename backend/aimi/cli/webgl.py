"""Optional Playwright probe for the declared presentation device."""


def probe():
    try:
        from playwright.sync_api import sync_playwright

        with sync_playwright() as pw:
            with pw.chromium.launch(channel="chrome", args=["--disable-background-networking"]) as browser:
                page = browser.new_page()
                renderer = page.evaluate("""() => {
                    const gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat:true });
                    if (!gl) return null;
                    const ext = gl.getExtension('WEBGL_debug_renderer_info');
                    return ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
                }""")
                return {
                    "renderer": renderer,
                    "browser": browser.version,
                    "accelerated": bool(renderer)
                    and not any(
                        s in renderer.lower()
                        for s in ["swiftshader", "llvmpipe", "software", "basic render", "warp"]
                    ),
                }
    except Exception as exc:
        return {
            "accelerated": None,
            "diagnostic": f"Probe unavailable ({type(exc).__name__}). Check Chrome and the test environment.",
        }
