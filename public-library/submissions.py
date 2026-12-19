"""Private, write-only submission inbox. Only reachable through the local proxy."""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import secrets
import shutil
import sqlite3
import struct
import wave
import zlib
from http.server import BaseHTTPRequestHandler, HTTPServer

MIB = 1024 * 1024
LIMIT = 10 * MIB
STORE = Path(os.environ.get("STATE_DIRECTORY", "."))
DB = STORE / "pending.sqlite3"
ROUTE = "/api/v1/submissions"


class Invalid(ValueError):
    pass


def require(condition, message="资源包格式或校验无效，请从 VidBricks 重新导出"):
    if not condition:
        raise Invalid(message)


def check_package(blob, ext):
    if ext == "wav":
        with wave.open(io.BytesIO(blob)) as wav:
            require(wav.getnchannels() in (1, 2) and 8000 <= wav.getframerate() <= 192000
                    and 0 < wav.getnframes() <= 60 * wav.getframerate(), "请提交 60 秒以内的单声道或双声道 PCM WAV")
            require(len(wav.readframes(wav.getnframes())) ==
                    wav.getnframes() * wav.getsampwidth() * wav.getnchannels(), "音频文件不完整")
        return
    # V1 only. Read the single fixed entry in memory, never extract or execute it.
    require(len(blob) >= 128 and blob[:4] == b"PK\x03\x04" and blob[30:43] == b"manifest.json")
    crc, packed, size = struct.unpack_from("<III", blob, 14)
    central = 43 + packed
    require(blob[6:10] == b"\0\0\x08\0" and blob[26:30] == b"\r\0\0\0")
    require(central + 81 == len(blob) and blob[central:central+4] == b"PK\x01\x02"
            and blob[central+46:central+59] == b"manifest.json" and blob[-22:-18] == b"PK\x05\x06"
            and blob[4:30] == blob[central+6:central+32] and struct.unpack_from("<HHIIH",blob,len(blob)-14)==(1,1,59,central,0))
    require(0 < size <= 16*MIB, "资源包解压后不能超过 16 MiB")
    stream = zlib.decompressobj(-15)
    raw = stream.decompress(blob[43:central], size+1)
    require(stream.eof and not stream.unused_data and len(raw)==size and zlib.crc32(raw)==crc)
    head, sep, payload = raw.partition(b',"data":')
    require(sep and raw.endswith(b"}") and head == b'{"schema":1,"sha256":"' +
            hashlib.sha256(payload[:-1]).hexdigest().encode() + b'"')
    data = json.loads(payload[:-1])
    items, media = data["items"], data["media"]
    require(isinstance(items,list) and 1<=len(items)<=512 and isinstance(media,list) and len(media)<=1024)
    require(ext=="vbpack" or len(items)==1)
    files=set()
    for asset in media:
        path=asset["file"]
        require(isinstance(path,str) and not path.startswith("/") and not set(path.split("/")) & {"",".",".."}
                and "\\" not in path and ":" not in path and path not in files)
        require(base64.b64decode(asset["bytes"],validate=True))
        files.add(path)
    for item in items:
        require(isinstance(item["name"],str) and item["name"].strip())
        require(sum(k in item for k in ("effect","part","path"))==1)
        if "part" in item:
            part=item["part"]
            require(ext!="vbeffect" and isinstance(part["layers"],list) and part["layers"])
            require(not part.get("drawing"),"暂不接受带自定义绘制源码的组件")
            require(all(path in files for path in part["assets"]))
        elif "effect" in item:
            require(ext!="vbcomponent" and isinstance(item["effect"]["type"],str))
        else:
            require(ext=="vbpack" and item["path"] in files)


def submit(data):
    require(isinstance(data,dict) and data.get("confirmed") is True,"请确认分发权限")
    meta={}
    for field,limit in (("title",100),("author",100),("source",500),("license",250),("ext",15)):
        v=data.get(field)
        require(isinstance(v,str) and 0<len(v.strip())<=limit and v.isprintable(),"请完整填写名称、作者、来源和许可")
        meta[field]=v.strip()
    require(meta["ext"] in ("vbeffect","vbcomponent","vbpack","wav"),"不支持的文件类型")
    blob=base64.b64decode(data["bytes"],validate=True)
    require(0<len(blob)<=LIMIT,"文件大小不得超过 10 MiB")
    check_package(blob,meta["ext"])
    digest=hashlib.sha256(blob).hexdigest()
    with sqlite3.connect(DB) as db:
        db.execute("""CREATE TABLE IF NOT EXISTS pending(
            ticket TEXT PRIMARY KEY, created TEXT DEFAULT CURRENT_TIMESTAMP,
            digest TEXT UNIQUE, metadata TEXT NOT NULL, payload BLOB NOT NULL)""")
        if db.execute("SELECT 1 FROM pending WHERE digest=?",(digest,)).fetchone():
            return 409,{"error":"相同文件已在待审核列表中，请勿重复提交"}
        count,used=db.execute("SELECT count(*),coalesce(sum(length(payload)),0) FROM pending").fetchone()
        if count>=2000 or used+len(blob)>512*MIB or shutil.disk_usage(STORE).free<10*1024*MIB+3*LIMIT:
            return 503,{"error":"审核队列已满，请稍后重试"}
        ticket=secrets.token_hex(8)
        meta["confirmed"]=True
        db.execute("INSERT INTO pending(ticket,digest,metadata,payload) VALUES(?,?,?,?)",
                   (ticket,digest,json.dumps(meta,ensure_ascii=False),blob))
    return 201,{"ticket":ticket,"status":"pending"}


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            require(self.path==ROUTE and self.headers.get_content_type()=="application/json","请求格式错误")
            length=int(self.headers.get("Content-Length","0"))
            require(0<length<=14*MIB,"请求大小无效")
            status,body=submit(json.loads(self.rfile.read(length)))
        except Invalid as err:
            status,body=400,{"error":str(err)}
        except (sqlite3.Error,OSError):
            status,body=503,{"error":"暂时无法保存投稿，请稍后重试"}
        except Exception:
            status,body=400,{"error":"文件或提交信息无效"}
        result=json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type","application/json")
        self.send_header("Cache-Control","no-store")
        self.send_header("Content-Length",str(len(result)))
        self.end_headers()
        self.wfile.write(result)


if __name__=="__main__":
    os.umask(0o077)
    HTTPServer(("127.0.0.1",18789),Handler).serve_forever()
