"""
موتور هشدار خودکار
- جمع‌آوری سیگنال‌های بازار و ساخت پیام فارسی
- ارسال به تلگرام / بله / وبهوک (CallMeBot و ...) / ایمیل
- زمان‌بندی روزانه در ساعت مشخص به وقت تهران
- قابل اجرا از cron هم:  python3 -m app.alerts --once
"""
from __future__ import annotations

import json
import os
import smtplib
import ssl
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(BASE, "data")
LOG_HTML = os.path.join(DATA, "alerts_log")
CONFIG_PATH = os.path.join(DATA, "alerts_config.json")
HISTORY_PATH = os.path.join(DATA, "alerts_history.json")
os.makedirs(LOG_HTML, exist_ok=True)

try:
    from zoneinfo import ZoneInfo
    TEHRAN = ZoneInfo("Asia/Tehran")
except Exception:  # noqa: BLE001
    TEHRAN = timezone(timedelta(hours=3, minutes=30), name="Asia/Tehran")

DEFAULT_CONFIG = {
    "enabled": False,
    "time": "09:30",
    "weekdays": [0, 1, 2, 3, 4, 5, 6],      # 0=دوشنبه ... 6=یکشنبه (پایتون)
    "market": "tse",
    "min_score": 60,
    "only_buy": True,
    "only_verified": False,
    "max_items": 8,
    "channels": {
        "telegram": {"enabled": False, "token": "", "chat_id": ""},
        "bale": {"enabled": False, "token": "", "chat_id": ""},
        "webhook": {"enabled": False, "url": "", "method": "POST"},
        "email": {"enabled": False, "host": "", "port": 587, "user": "", "password": "",
                  "to": "", "use_tls": True},
    },
    "last_run_date": "",
    "last_run_ts": 0,
}

_lock = threading.Lock()
_sched_started = False


# ---------------------------------------------------------------------------
# تنظیمات
# ---------------------------------------------------------------------------
def _merge(base, upd):
    out = dict(base)
    for k, v in (upd or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _merge(out[k], v)
        else:
            out[k] = v
    return out


def load_config():
    if os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                return _merge(DEFAULT_CONFIG, json.load(f))
        except Exception:  # noqa: BLE001
            pass
    return dict(DEFAULT_CONFIG)


def save_config(cfg):
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=1)
    return cfg


def public_config():
    """نسخه‌ای که به مرورگر می‌رود (توکن‌ها ماسک می‌شوند)"""
    cfg = json.loads(json.dumps(load_config()))
    ch = cfg.get("channels", {})
    for name in ("telegram", "bale"):
        t = ch.get(name, {}).get("token") or ""
        if t:
            ch[name]["token_set"] = True
            ch[name]["token"] = t[:6] + "…" + t[-4:] if len(t) > 12 else "•••"
    em = ch.get("email", {})
    if em.get("password"):
        em["password_set"] = True
        em["password"] = "•••"
    return cfg


def now_tehran():
    return datetime.now(TEHRAN)


def next_run_info():
    cfg = load_config()
    if not cfg.get("enabled"):
        return {"enabled": False, "next": None}
    now = now_tehran()
    hh, mm = [int(x) for x in (cfg.get("time") or "09:30").split(":")[:2]]
    for add in range(0, 8):
        d = (now + timedelta(days=add)).date()
        cand = datetime(d.year, d.month, d.day, hh, mm, tzinfo=TEHRAN)
        if cand <= now:
            continue
        if d.weekday() not in cfg.get("weekdays", DEFAULT_CONFIG["weekdays"]):
            continue
        return {"enabled": True, "next": cand.isoformat(), "next_fa": cand.strftime("%Y-%m-%d %H:%M"),
                "server_time": now.strftime("%Y-%m-%d %H:%M"), "last_run": cfg.get("last_run_ts") or None}
    return {"enabled": True, "next": None}


# ---------------------------------------------------------------------------
# جمع‌آوری سیگنال‌ها
# ---------------------------------------------------------------------------
def _fmt(v):
    if v is None:
        return "—"
    a = abs(v)
    return f"{v:,.0f}" if a >= 100 else f"{v:,.2f}"


def build_scan(market="tse"):
    """اسکن مستقل (برای cron) — همان منطق اسکرینر"""
    from app import ai, analytics, data  # noqa: F401  (import دیرهنگام برای جلوگیری از چرخه)

    bench = data.bench_symbol(market)
    bcandles, _, _ = data.get_candles(market, bench)
    bS = analytics.build(bcandles, bcandles)
    regime = ai.market_regime(bS)
    rows = []
    for item in data.MARKETS[market]["symbols"]:
        sym = item["symbol"]
        if sym == bench:
            continue
        try:
            candles, source, _ = data.get_candles(market, sym)
            S = analytics.build(candles, bcandles)
            A = analytics.analyze(S, regime["risk_multiplier"])
            rows.append({
                "symbol": sym, "name": item["name"], "sector": item["sector"],
                "price": A["detail"]["close"], "change": A["detail"]["change_1d"],
                "score": A["score"], "action": A["action"], "action_fa": A["action_fa"],
                "flow": A["flow"], "rsi": A["detail"]["rsi"], "all_low": A["all_low"],
                "buy_zone": A["trade"]["buy_zone"], "stop": A["trade"]["stop"],
                "targets": A["trade"]["targets"], "verified": source != "sim",  # live یا imported
                "reasons": A["reasons"][:2],
            })
        except Exception:  # noqa: BLE001
            continue
    rows.sort(key=lambda r: -r["score"])
    return {"market": market, "regime": regime, "rows": rows}


def select_signals(scan, cfg):
    rows = scan["rows"]
    items = [r for r in rows if not (cfg.get("only_buy") and r["action"] not in ("BUY", "ACCUMULATE"))]
    items = [r for r in items if r["score"] >= float(cfg.get("min_score") or 0)]
    if cfg.get("only_verified"):
        items = [r for r in items if r.get("verified")]
    return items[: int(cfg.get("max_items") or 8)]


def build_message(scan, cfg, items):
    market_fa = "بورس تهران" if scan["market"] == "tse" else "بازارهای جهانی"
    reg = scan["regime"]
    now = now_tehran()
    cur = "تومان" if scan["market"] == "tse" else "$"
    unverified = sum(1 for r in scan["rows"] if not r.get("verified"))

    lines = []
    lines.append(f"🔔 <b>شکارچی سهام — {market_fa}</b>")
    lines.append(f"🗓 {now.strftime('%Y-%m-%d')} ساعت {now.strftime('%H:%M')} (تهران)")
    lines.append(f"📊 رژیم بازار: <b>{reg['label_fa']}</b> (بازده ۶۰ روزه {reg['ret60']}٪)")
    lines.append("")

    if not items:
        lines.append("امروز سیگنال معتبری با آستانه‌های تعیین‌شده پیدا نشد. بهتر است دست نگه دارید.")
    else:
        lines.append(f"<b>{len(items)} سیگنال برتر:</b>")
        for k, r in enumerate(items, 1):
            bz = r.get("buy_zone") or []
            tgt = r.get("targets") or []
            lines.append(f"\n<b>{k}. {r['symbol']}</b> — {r['action_fa']} | امتیاز {r['score']:.0f}")
            lines.append(f"   قیمت: {_fmt(r['price'])} {cur} ({r['change']:+.2f}٪) | جریان پول {r['flow']:.0f} | RSI {r['rsi']:.1f}")
            if bz:
                lines.append(f"   ناحیه خرید: {_fmt(bz[0])} تا {_fmt(bz[1])}")
            if r.get("stop"):
                lines.append(f"   حد ضرر: {_fmt(r['stop'])}   اهداف: {' / '.join(_fmt(t) for t in tgt[:3])}")
            if r.get("all_low"):
                lines.append("   🎯 هر سه اندیکاتور در کف")
            if not r.get("verified"):
                lines.append("   ⚠️ داده این نماد شبیه‌سازی است (غیرقابل استناد)")

    if unverified:
        lines.append(f"\n⚠️ {unverified} نماد در این اسکن داده واقعی نداشت.")
    lines.append("\n— تحلیل کمی است، نه توصیه سرمایه‌گذاری. با حد ضرر معامله کنید.")
    return "\n".join(lines)


def build_html(scan, cfg, items, text):
    market_fa = "بورس تهران" if scan["market"] == "tse" else "بازارهای جهانی"
    reg = scan["regime"]
    cur = "تومان" if scan["market"] == "tse" else "$"
    rows_html = ""
    for r in items:
        bz = r.get("buy_zone") or [0, 0]
        rows_html += f"""
        <tr>
          <td><b>{r['symbol']}</b><br><small>{r['name']}</small></td>
          <td>{r['action_fa']}</td>
          <td class="num">{r['score']:.0f}</td>
          <td class="num">{_fmt(r['price'])}</td>
          <td class="num">{r['change']:+.2f}%</td>
          <td class="num">{r['rsi']:.1f}</td>
          <td class="num">{r['flow']:.0f}</td>
          <td class="num">{_fmt(bz[0])} – {_fmt(bz[1])}</td>
          <td class="num">{_fmt(r.get('stop'))}</td>
          <td class="num">{' / '.join(_fmt(t) for t in (r.get('targets') or [])[:3])}</td>
          <td>{'🎯' if r.get('all_low') else ''}{' ⚠️' if not r.get('verified') else ''}</td>
        </tr>"""
    return f"""<!DOCTYPE html><html lang="fa" dir="rtl"><head><meta charset="utf-8">
<title>گزارش هشدار — {market_fa}</title>
<style>
 body{{font-family:Vazirmatn,Tahoma,sans-serif;background:#0b1220;color:#e8eef9;padding:22px}}
 h1{{font-size:19px}} .meta{{color:#93a3b8;font-size:13px;margin-bottom:14px}}
 table{{width:100%;border-collapse:collapse;font-size:13px}}
 th,td{{padding:8px;border-bottom:1px solid #1e293b;text-align:right}}
 th{{color:#94a3b8;font-size:11.5px}} .num{{font-variant-numeric:tabular-nums}}
 small{{color:#64748b}} .box{{background:#111a2c;border:1px solid #1e293b;border-radius:12px;padding:14px;margin-top:16px;white-space:pre-wrap;font-size:12.5px;color:#cbd5e1}}
</style></head><body>
<h1>🔔 گزارش هشدار — {market_fa}</h1>
<div class="meta">{now_tehran().strftime('%Y-%m-%d %H:%M')} (تهران) · رژیم بازار: {reg['label_fa']} · {len(items)} سیگنال · واحد: {cur}</div>
<table><thead><tr><th>نماد</th><th>سیگنال</th><th>امتیاز</th><th>قیمت</th><th>تغییر</th><th>RSI</th><th>جریان پول</th><th>ناحیه خرید</th><th>حد ضرر</th><th>اهداف</th><th></th></tr></thead>
<tbody>{rows_html}</tbody></table>
<div class="box">{text}</div>
</body></html>"""


# ---------------------------------------------------------------------------
# کانال‌های ارسال
# ---------------------------------------------------------------------------
def _http(url, data=None, headers=None, timeout=15):
    body = None
    hdr = {"User-Agent": "BourseAI/1.0", **(headers or {})}
    if data is not None:
        body = json.dumps(data).encode("utf-8")
        hdr.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(url, data=body, headers=hdr)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "ignore")


def _tg_send(base, token, chat_id, text):
    url = f"{base}/bot{token}/sendMessage"
    res = _http(url, {"chat_id": chat_id, "text": text, "parse_mode": "HTML",
                      "disable_web_page_preview": True})
    return res[:200]


def send_telegram(ch, text):
    if not (ch.get("token") and ch.get("chat_id")):
        raise ValueError("توکن یا chat_id تلگرام تنظیم نشده")
    return _tg_send("https://api.telegram.org", ch["token"], ch["chat_id"], text)


def send_bale(ch, text):
    if not (ch.get("token") and ch.get("chat_id")):
        raise ValueError("توکن یا chat_id بله تنظیم نشده")
    return _tg_send("https://tapi.bale.ai", ch["token"], ch["chat_id"], text)


def send_webhook(ch, text):
    url = (ch.get("url") or "").strip()
    if not url:
        raise ValueError("آدرس وبهوک تنظیم نشده")
    plain = text.replace("<b>", "").replace("</b>", "")
    if "{text}" in url:
        target = url.replace("{text}", urllib.parse.quote(plain))
        return _http(target)[:200]
    if (ch.get("method") or "POST").upper() == "GET":
        sep = "&" if "?" in url else "?"
        return _http(url + sep + "text=" + urllib.parse.quote(plain))[:200]
    return _http(url, {"text": plain, "html": text})[:200]


def send_email(ch, subject, text, html=None):
    host, port = ch.get("host"), int(ch.get("port") or 587)
    if not (host and ch.get("user") and ch.get("password") and ch.get("to")):
        raise ValueError("تنظیمات ایمیل کامل نیست (host/user/password/to)")
    plain = text.replace("<b>", "").replace("</b>", "")
    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = ch["user"]
    msg["To"] = ch["to"]
    msg.attach(MIMEText(plain, "plain", "utf-8"))
    if html:
        msg.attach(MIMEText(html, "html", "utf-8"))
    ctx = ssl.create_default_context()
    if ch.get("use_tls", True):
        with smtplib.SMTP(host, port, timeout=20) as s:
            s.starttls(context=ctx)
            s.login(ch["user"], ch["password"])
            s.sendmail(ch["user"], [x.strip() for x in ch["to"].split(",")], msg.as_string())
    else:
        with smtplib.SMTP_SSL(host, port, timeout=20, context=ctx) as s:
            s.login(ch["user"], ch["password"])
            s.sendmail(ch["user"], [x.strip() for x in ch["to"].split(",")], msg.as_string())
    return "email sent"


def dispatch(text, subject, html=None, only=None):
    """ارسال به همه کانال‌های فعال — خروجی: نتیجه هر کانال"""
    cfg = load_config()
    chs = cfg.get("channels", {})
    out = []
    for name, fn in (("telegram", lambda c: send_telegram(c, text)),
                     ("bale", lambda c: send_bale(c, text)),
                     ("webhook", lambda c: send_webhook(c, text)),
                     ("email", lambda c: send_email(c, subject, text, html))):
        ch = chs.get(name) or {}
        if only and name != only:
            continue
        if not ch.get("enabled") and not only:
            continue
        try:
            r = fn(ch)
            out.append({"channel": name, "ok": True, "detail": str(r)[:160]})
        except Exception as e:  # noqa: BLE001
            out.append({"channel": name, "ok": False, "detail": f"{type(e).__name__}: {e}"[:200]})
    return out


# ---------------------------------------------------------------------------
# اجرای هشدار
# ---------------------------------------------------------------------------
def run_once(force=False, market=None, dry_run=False):
    cfg = load_config()
    market = market or cfg.get("market") or "tse"
    scan = build_scan(market)
    items = select_signals(scan, cfg)
    text = build_message(scan, cfg, items)
    html = build_html(scan, cfg, items, text)
    subject = f"🔔 سیگنال‌های {market.upper()} — {now_tehran().strftime('%Y-%m-%d %H:%M')}"

    # آرشیو گزارش
    stamp = now_tehran().strftime("%Y-%m-%d_%H%M")
    path = os.path.join(LOG_HTML, f"{market}_{stamp}.html")
    with open(path, "w", encoding="utf-8") as f:
        f.write(html)

    results = []
    if not dry_run:
        results = dispatch(text, subject, html)

    record = {
        "ts": time.time(), "time_fa": now_tehran().strftime("%Y-%m-%d %H:%M"),
        "market": market, "signals": len(items), "results": results,
        "report": os.path.basename(path), "dry_run": bool(dry_run),
        "symbols": [r["symbol"] for r in items],
    }
    hist = []
    if os.path.exists(HISTORY_PATH):
        try:
            with open(HISTORY_PATH, "r", encoding="utf-8") as f:
                hist = json.load(f)
        except Exception:  # noqa: BLE001
            hist = []
    hist.insert(0, record)
    with open(HISTORY_PATH, "w", encoding="utf-8") as f:
        json.dump(hist[:200], f, ensure_ascii=False, indent=1)

    if not dry_run:
        cfg["last_run_date"] = now_tehran().strftime("%Y-%m-%d")
        cfg["last_run_ts"] = time.time()
        save_config(cfg)

    return {"ok": True, "signals": len(items), "message": text, "results": results,
            "report": os.path.basename(path), "symbols": [r["symbol"] for r in items]}


def history(limit=20):
    if not os.path.exists(HISTORY_PATH):
        return []
    try:
        with open(HISTORY_PATH, "r", encoding="utf-8") as f:
            return json.load(f)[:limit]
    except Exception:  # noqa: BLE001
        return []


# ---------------------------------------------------------------------------
# زمان‌بند
# ---------------------------------------------------------------------------
def _scheduler_loop():
    while True:
        try:
            cfg = load_config()
            if cfg.get("enabled"):
                now = now_tehran()
                today = now.strftime("%Y-%m-%d")
                hh, mm = [int(x) for x in (cfg.get("time") or "09:30").split(":")[:2]]
                due = (now.hour, now.minute) >= (hh, mm)
                weekday_ok = now.weekday() in cfg.get("weekdays", [0, 1, 2, 3, 4, 5, 6])
                if due and weekday_ok and cfg.get("last_run_date") != today:
                    run_once()
        except Exception as e:  # noqa: BLE001
            print(f"[alerts] خطا در زمان‌بند: {e}", flush=True)
        time.sleep(30)


def start_scheduler():
    global _sched_started
    with _lock:
        if _sched_started:
            return
        _sched_started = True
    th = threading.Thread(target=_scheduler_loop, daemon=True, name="alerts-scheduler")
    th.start()
    print("[alerts] زمان‌بند فعال شد", flush=True)


if __name__ == "__main__":
    import sys
    if "--once" in sys.argv:
        mkt = None
        for i, a in enumerate(sys.argv):
            if a == "--market" and i + 1 < len(sys.argv):
                mkt = sys.argv[i + 1]
        res = run_once(market=mkt)
        print(res["message"])
        print("\nنتیجه ارسال:", res["results"])
    elif "--daemon" in sys.argv:
        start_scheduler()
        while True:
            time.sleep(3600)
    else:
        print("استفاده:  python3 -m app.alerts --once [--market tse|global]   یا   --daemon")
