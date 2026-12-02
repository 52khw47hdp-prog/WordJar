# 词罐 · 输出造句 本地 AI 代理
# 浏览器直连接口被跨域拦掉时，运行本机 127.0.0.1:8790 转发请求。
# 用法：py 造句代理.py     或双击 启动造句代理.bat
import json, urllib.request, urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = 8790


class Handler(BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Authorization')
        self.send_header('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')

    def _json(self, code, obj):
        data = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self._cors()
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        if self.path.startswith('/ping'):
            self._json(200, {'ok': True, 'name': 'cizao-ai-proxy', 'v': 1})
        else:
            self._json(404, {'error': 'not found'})

    def do_POST(self):
        if not self.path.startswith('/chat'):
            self._json(404, {'error': 'not found'})
            return
        try:
            n = int(self.headers.get('Content-Length') or 0)
            body = json.loads(self.rfile.read(n).decode('utf-8'))
            base = (body.get('base') or '').strip().rstrip('/')
            key = body.get('key') or ''
            payload = {'model': body.get('model'), 'messages': body.get('messages') or []}
            if body.get('temperature') is not None:
                payload['temperature'] = body['temperature']
            if body.get('max_tokens') is not None:
                payload['max_tokens'] = body['max_tokens']

            req = urllib.request.Request(
                base + '/chat/completions',
                data=json.dumps(payload, ensure_ascii=False).encode('utf-8'),
                headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key},
                method='POST')
            try:
                with urllib.request.urlopen(req, timeout=90) as r:
                    raw = r.read()
                self.send_response(r.status)
            except urllib.error.HTTPError as e:
                raw = e.read()
                self.send_response(e.code)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self._cors()
            self.send_header('Content-Length', str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
        except Exception as e:
            self._json(500, {'error': str(e)})

    def log_message(self, fmt, *args):
        print('[proxy] ' + (fmt % args))


if __name__ == '__main__':
    print('================ 词罐 · 造句 AI 代理 ================')
    print('地址：http://127.0.0.1:%d' % PORT)
    print('用法：在网站「API 设置」里把请求方式改成「本地代理」')
    print('这个窗口保持打开，用完再关。')
    print('====================================================')
    ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
