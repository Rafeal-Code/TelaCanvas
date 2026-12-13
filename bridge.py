from aiohttp import web
import library
import seed

origin = "http://127.0.0.1:17888"


@web.middleware
async def local(r, handler):
    if (
        r.host != "127.0.0.1:17889"
        or r.headers.get("Origin", origin) != origin
        or r.headers.get("Sec-Fetch-Site") == "cross-site"
    ):
        raise web.HTTPForbidden()
    if r.method == "POST" and r.headers.get("Origin") != origin:
        raise web.HTTPForbidden()
    try:
        res = web.Response() if r.method == "OPTIONS" else await handler(r)
    except web.HTTPException as ex:
        res = ex
    res.headers.update(
        {
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Headers": "Content-Type",
            "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
        }
    )
    return res


app = web.Application(middlewares=[local])
app.router.add_route("*", "/lib/{path:.*}", library.handle)
app.router.add_route("*", "/seed/{path:.*}", seed.handle)
web.run_app(app, host="127.0.0.1", port=17889, access_log=None)
