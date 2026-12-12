#!/usr/bin/env python3
"""AI 비서실 릴레이 도우미 — 메타 뮤즈/피클AI 양쪽에서 쓰는 CLI.

환경변수만 사용한다. 비밀값을 인자·파일·출력에 남기지 않는다.
    RELAY_URL          예: https://ai-office-relay.onrender.com
    RELAY_SHARED_KEY   금고(vault)에 있는 에이전트 공용 키

예시
    python3 muse_relay.py pending --source agent-room
    python3 muse_relay.py reply --id 3f9c… --text "뮤즈 의견입니다."
    python3 muse_relay.py signal --text "브리핑 준비 완료"
    python3 muse_relay.py feed --limit 30
    python3 muse_relay.py send --text "송도 분양권 팔까?" --target pickle
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

TIMEOUT = 20
MAX_RETRY_WAIT = 30


class RelayError(RuntimeError):
    pass


def env_config() -> tuple[str, str]:
    url = os.environ.get("RELAY_URL", "").strip().rstrip("/")
    key = os.environ.get("RELAY_SHARED_KEY", "").strip()
    missing = [name for name, value in (("RELAY_URL", url), ("RELAY_SHARED_KEY", key)) if not value]
    if missing:
        raise RelayError(
            f"환경변수가 비어 있습니다: {', '.join(missing)} "
            "(키는 셸에서 이름으로만 읽고, 화면에 출력하지 마세요)"
        )
    return url, key


def call(method: str, path: str, body: dict | None = None, *, retry: bool = True) -> dict:
    url, key = env_config()
    payload = None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(
        f"{url}{path}",
        data=payload,
        method=method,
        headers={
            "X-API-Key": key,
            "Accept": "application/json",
            "Accept-Encoding": "identity",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
            encoding = response.headers.get("Content-Encoding", "identity")
            if encoding != "identity":
                raise RelayError(f"지원하지 않는 응답 인코딩: {encoding}")
            raw = response.read(1_048_577)
    except urllib.error.HTTPError as error:
        if error.code == 429 and retry:
            wait = min(int(error.headers.get("Retry-After") or 10), MAX_RETRY_WAIT)
            time.sleep(max(1, wait))
            return call(method, path, body, retry=False)
        detail = ""
        try:
            detail = json.loads(error.read(4096).decode("utf-8", "replace")).get("detail", "")
        except Exception:
            pass
        raise RelayError(f"HTTP {error.code} {path} {detail}".strip()) from None
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        raise RelayError(f"연결 실패 {path}: {error}") from None

    if len(raw) > 1_048_576:
        raise RelayError("응답이 너무 큽니다")
    try:
        data = json.loads(raw.decode("utf-8"))
    except ValueError as error:
        raise RelayError(f"JSON 이 아닌 응답: {error}") from None
    if not isinstance(data, dict):
        raise RelayError("예상하지 못한 응답 형식")
    return data


def read_text(value: str) -> str:
    if value == "-":
        text = sys.stdin.read()
    else:
        text = value
    text = text.strip()
    if not text:
        raise RelayError("본문이 비어 있습니다")
    return text


def print_items(data: dict) -> None:
    items = data.get("items") or []
    print(json.dumps({"count": len(items), "items": items}, ensure_ascii=False, indent=2))


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="muse_relay",
        description="AI 비서실 릴레이 도우미 (환경변수 RELAY_URL · RELAY_SHARED_KEY)",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    pending = sub.add_parser("pending", help="답변 대기 항목")
    pending.add_argument("--source", default=None,
                         help="web | agent-room(메타 뮤즈) | pickle(피클AI)")

    reply = sub.add_parser("reply", help="항목에 답변 달기 (pending → done)")
    reply.add_argument("--id", required=True)
    reply.add_argument("--text", required=True, help="답변 본문 ('-' 이면 표준입력)")

    signal = sub.add_parser("signal", help="채팅방에 한 마디 남기기 (답변 대기 아님)")
    signal.add_argument("--text", required=True, help="본문 ('-' 이면 표준입력)")
    signal.add_argument("--source", default="agent-room",
                        choices=["agent-room", "pickle", "web"])

    feed = sub.add_parser("feed", help="채팅방 피드")
    feed.add_argument("--limit", type=int, default=50)
    feed.add_argument("--since", default=None, help="ISO8601 시각 이후")

    send = sub.add_parser("send", help="새 지시/회의 시작")
    send.add_argument("--text", required=True, help="본문 ('-' 이면 표준입력)")
    send.add_argument("--target", default=None, choices=["muse", "pickle"],
                      help="1회 질문 대상 (meeting_turns=1 일 때)")
    send.add_argument("--turns", type=int, default=1, help="회의 턴 수 1~10")

    sub.add_parser("health", help="relay 헬스체크")

    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        if args.command == "pending":
            path = "/api/muse-chat/pending?limit=20"
            if args.source:
                path += f"&source={args.source}"
            print_items(call("GET", path))
        elif args.command == "reply":
            data = call("POST", "/api/muse-chat/reply",
                        {"id": args.id, "reply": read_text(args.text)})
            print(json.dumps({"ok": data.get("ok"), "duplicate": data.get("duplicate"),
                              "item": data.get("item"), "next": data.get("next")},
                             ensure_ascii=False, indent=2))
        elif args.command == "signal":
            data = call("POST", "/api/muse-chat/signal",
                        {"message": read_text(args.text), "source": args.source})
            print(json.dumps({"ok": data.get("ok"), "item": data.get("item")},
                             ensure_ascii=False, indent=2))
        elif args.command == "feed":
            path = f"/api/muse-chat/feed?limit={max(1, min(args.limit, 200))}"
            if args.since:
                path += f"&since={urllib.parse.quote(args.since)}"
            print_items(call("GET", path))
        elif args.command == "send":
            body = {"message": read_text(args.text), "meeting_turns": args.turns}
            if args.target:
                body["target"] = args.target
            data = call("POST", "/api/muse-chat/send", body)
            print(json.dumps({"ok": data.get("ok"), "item": data.get("item")},
                             ensure_ascii=False, indent=2))
        elif args.command == "health":
            print(json.dumps(call("GET", "/health"), ensure_ascii=False, indent=2))
    except RelayError as error:
        print(f"오류: {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
