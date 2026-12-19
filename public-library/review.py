"""Run locally on the server as the inbox administrator, never through HTTP."""
import argparse
import json
from pathlib import Path
import sqlite3

parser=argparse.ArgumentParser()
parser.add_argument("action",choices=["list","export","remove"])
parser.add_argument("ticket",nargs="?")
parser.add_argument("--digest")
args=parser.parse_args()
with sqlite3.connect("file:/var/lib/vidbricks-submissions/pending.sqlite3?mode=rw",uri=True) as db:
    if args.action=="list":
        for row in db.execute("select ticket,created,digest,metadata,length(payload) from pending order by created"):
            print(json.dumps(row,ensure_ascii=False))
    else:
        record=db.execute("select digest,metadata,payload from pending where ticket=?",(args.ticket,)).fetchone()
        if not record:
            raise SystemExit("没有对应投稿")
        digest,meta,blob=record
        if args.action=="export":
            with Path(args.ticket+"."+json.loads(meta)["ext"]).open("xb") as file:
                file.write(blob)
            print(meta,digest)
        else:
            if digest!=args.digest:
                raise SystemExit("请同时指定核对过的 --digest")
            db.execute("delete from pending where ticket=? and digest=?",(args.ticket,digest))
