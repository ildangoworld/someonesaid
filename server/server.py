"""Haru community HTTP service. Requires Python 3.11+ and no dependencies."""

import argparse
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
import hashlib
from http.cookies import SimpleCookie, CookieError
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
import mimetypes
import os
from pathlib import Path
import re
import secrets
import sqlite3
import time
import unicodedata
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
KST = timezone(timedelta(hours=9))
WEATHER_CITIES = json.loads((ROOT / 'web/korea-weather.json').read_text(encoding='utf-8'))


@lru_cache(maxsize=64)
def fetch_city_weather(city, cache_window):
    latitude, longitude = WEATHER_CITIES[city]
    query = urlencode({
        'latitude': latitude, 'longitude': longitude, 'timezone': 'Asia/Seoul',
        'forecast_days': 1, 'current': 'weather_code', 'daily': 'temperature_2m_min,temperature_2m_max',
    })
    with urlopen('https://api.open-meteo.com/v1/forecast?' + query, timeout=6) as response:
        forecast = json.loads(response.read(65536))
    result = {
        'low': forecast['daily']['temperature_2m_min'][0],
        'high': forecast['daily']['temperature_2m_max'][0],
        'code': forecast['current']['weather_code'],
    }
    if not all(isinstance(value, (int, float)) and math.isfinite(value) for value in result.values()):
        raise ValueError('Forecast data missing')
    return result


SUBMISSION_RULES = json.loads((ROOT / 'web/submission-rules.json').read_text(encoding='utf-8'))
CATEGORIES = set(SUBMISSION_RULES['categories'])


def validate_quote_text(text):
    compact = ''.join(char for char in unicodedata.normalize('NFKC', text).lower() if char.isalnum())
    if any(unicodedata.normalize('NFKC', term) in compact for term in SUBMISSION_RULES['blockedTerms']):
        raise APIError(400, '비속어나 공격적인 표현을 빼고 다시 적어 주세요.')

EPOCH = date(1970, 1, 1)
SESSION_AGE = 30 * 24 * 3600
TERMS_VERSION = '2026-12-10'
COMMUNITY_SAFETY_SCHEMA = (ROOT / 'sites/migrations/0003_community_safety.sql').read_text(encoding='utf-8')
VISIBLE_COMMENT = 'NOT EXISTS(SELECT 1 FROM hidden_comments h WHERE h.comment_id=c.id)'


def visible_author(column):
    return f"""NOT EXISTS(SELECT 1 FROM user_blocks b
        WHERE (b.blocker_id=?1 AND b.blocked_id={column}) OR (b.blocked_id=?1 AND b.blocker_id={column}))"""

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, password TEXT NOT NULL,
    admin INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS quotes (
    id TEXT PRIMARY KEY, text TEXT NOT NULL, author TEXT NOT NULL, category TEXT NOT NULL,
    user_id INTEGER REFERENCES users ON DELETE CASCADE, day TEXT,
    hidden INTEGER NOT NULL DEFAULT 0, UNIQUE(user_id, day)
);
CREATE TABLE IF NOT EXISTS daily (
    day TEXT PRIMARY KEY, ids TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY, quote_id TEXT NOT NULL REFERENCES quotes ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    text TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS quote_votes (
    quote_id TEXT NOT NULL REFERENCES quotes ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    value INTEGER NOT NULL CHECK(value IN (-1, 1)), PRIMARY KEY(quote_id, user_id)
);
CREATE TABLE IF NOT EXISTS comment_votes (
    comment_id TEXT NOT NULL REFERENCES comments ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    value INTEGER NOT NULL CHECK(value IN (-1, 1)), PRIMARY KEY(comment_id, user_id)
);
CREATE TABLE IF NOT EXISTS reports (
    quote_id TEXT NOT NULL REFERENCES quotes ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    reason TEXT NOT NULL, PRIMARY KEY(quote_id, user_id)
);
CREATE TABLE IF NOT EXISTS comment_reports (
    comment_id TEXT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    reviewed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(comment_id, user_id)
);
CREATE INDEX IF NOT EXISTS comments_by_quote ON comments(quote_id);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
"""


class APIError(Exception):
    def __init__(self, status, message):
        self.status = status
        self.message = message


def today():
    return datetime.now(KST).date()


def connect(path):
    db = sqlite3.connect(path, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA foreign_keys = ON')
    return db


def password_hash(password, salt=None):
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=16384, r=8, p=1)
    return f'{salt.hex()}:{digest.hex()}'


def password_matches(password, stored):
    return secrets.compare_digest(password_hash(password, bytes.fromhex(stored.split(':')[0])), stored)


def normalized(value, maximum, message, minimum=1, single_line=False):
    if not isinstance(value, str):
        raise APIError(400, message)
    value = unicodedata.normalize('NFC', value)
    if single_line and (value.splitlines() != [value] or '\t' in value):
        raise APIError(400, message)
    value = value.strip()
    if not minimum <= len(value) <= maximum or any(unicodedata.category(char) in {'Cs', 'Cc'} and char not in '\n\t' for char in value):
        raise APIError(400, message)
    return value


def validated_password(password, minimum):
    if not isinstance(password, str) or not minimum <= len(password) <= 128 or any(unicodedata.category(char) == 'Cs' for char in password):
        raise APIError(400, '비밀번호는 6~128자로 입력해 주세요.')
    return password


def token_digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


class CommunityServer(ThreadingHTTPServer):
    def __init__(self, address, database, seeds, web, secure_cookie=False):
        self.database = database
        self.seeds = json.loads(Path(seeds).read_text(encoding='utf-8'))
        self.web = Path(web).resolve()
        self.archived_seed_ids = {q['id'] for q in self.seeds if q.get('inRotation') is False}
        self.secure_cookie = secure_cookie
        if len(self.seeds) < 3 or len({quote['id'] for quote in self.seeds}) != len(self.seeds):
            raise ValueError('At least three seeds with unique IDs are required.')
        with closing(connect(database)) as db, db:
            db.execute('PRAGMA journal_mode = WAL')
            db.executescript(SCHEMA + COMMUNITY_SAFETY_SCHEMA)
            db.execute("UPDATE quotes SET author=? WHERE user_id IS NULL AND author IN (?,?)",
                       ('누군가의 문장 편집부', '하루한문장 편집부','누군가의 한 문장 편집부'))
            for table, column in [('users', 'suspended'), ('reports', 'reviewed')]:
                if column not in {row['name'] for row in db.execute(f'PRAGMA table_info({table})')}:
                    db.execute(f'ALTER TABLE {table} ADD COLUMN {column} INTEGER NOT NULL DEFAULT 0')
            if 'login_id' not in {row['name'] for row in db.execute('PRAGMA table_info(users)')}:
                db.execute('ALTER TABLE users ADD COLUMN login_id TEXT COLLATE NOCASE')
            db.execute('CREATE UNIQUE INDEX IF NOT EXISTS users_login_id ON users(login_id)')
            db.executemany(
                'INSERT OR IGNORE INTO quotes(id, text, author, category) VALUES(:id,:text,:author,:category)',
                self.seeds,
            )
        super().__init__(address, Handler)


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.dispatch('GET')

    def do_POST(self):
        self.dispatch('POST')

    def do_DELETE(self):
        self.dispatch('DELETE')

    def dispatch(self, method):
        try:
            request = urlsplit(self.path)
            self.cookie = None
            if not request.path.startswith('/api/'):
                if method != 'GET':
                    raise APIError(405, '지원하지 않는 요청이에요.')
                self.static(request.path)
                return
            if method == 'GET' and request.path == '/api/weather':
                city = parse_qs(request.query).get('city', [''])[0]
                if city not in WEATHER_CITIES:
                    raise APIError(400, '지원되는 지역을 선택해 주세요.')
                try:
                    forecast = fetch_city_weather(city, int(time.time()) // 600)
                except (OSError, ValueError, KeyError, IndexError, TypeError):
                    raise APIError(503, '날씨를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.') from None
                self.json_response(200, forecast)
                return
            if method != 'GET' and self.headers.get('Sec-Fetch-Site') in {'same-site', 'cross-site'}:
                raise APIError(403, '이 사이트에서 다시 요청해 주세요.')
            body = self.read_json() if method in {'POST', 'DELETE'} else {}
            with closing(connect(self.server.database)) as db, db:
                if method in {'POST', 'DELETE'} and request.path not in {'/api/login', '/api/signup'}:
                    db.execute('BEGIN IMMEDIATE')
                payload = self.api(db, method, request.path, parse_qs(request.query, keep_blank_values=True), body)
            self.json_response(200, payload)
        except APIError as error:
            self.json_response(error.status, {'error': error.message})
        except (ValueError, UnicodeError):
            self.json_response(400, {'error': '요청 내용을 확인해 주세요.'})
        except sqlite3.Error as error:
            self.log_error('Database request failed: %s', type(error).__name__)
            self.json_response(503, {'error': '잠시 후 다시 시도해 주세요.'})

    def read_json(self):
        content_length = int(self.headers.get('Content-Length', '0'))
        if not 0 <= content_length <= 16000:
            raise APIError(413, '요청이 너무 길어요.')
        if content_length == 0:
            return {}
        if self.headers.get_content_type() != 'application/json':
            raise APIError(415, 'JSON 형식으로 요청해 주세요.')
        body = json.loads(self.rfile.read(content_length).decode('utf-8'))
        if not isinstance(body, dict):
            raise APIError(400, '요청 내용을 확인해 주세요.')
        return body

    def respond(self, status, body, content_type, cache='no-store', frame_options='DENY'):
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', cache)
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'same-origin')
        self.send_header('X-Frame-Options', frame_options)
        if self.cookie:
            self.send_header('Set-Cookie', self.cookie)
        self.end_headers()
        self.wfile.write(body)

    def json_response(self, status, body):
        self.respond(status, json.dumps(body, ensure_ascii=False).encode(), 'application/json; charset=utf-8')

    def static(self, path):
        if path == '/seeds.json':
            with closing(connect(self.server.database)) as db:
                seeds = [self.public_quote(row) for row in db.execute(
                    'SELECT * FROM quotes WHERE hidden=0 AND user_id IS NULL ORDER BY id'
                ) if row['id'] not in self.server.archived_seed_ids]
            self.json_response(200, seeds)
            return
        public = re.fullmatch(r'/(privacy|support|terms|delete-account)/?', path)
        if public:
            path = '/' + public[1] + '.html'
        if path in {'/admin', '/admin/'}:
            path = '/admin.html'
        if path == '/' or re.fullmatch(r'/q/[^/]+/?', path):
            path = '/index.html'
        file = (self.server.web / path.lstrip('/')).resolve()
        if not file.is_relative_to(self.server.web) or not file.is_file() or file.name.startswith('.'):
            raise APIError(404, '페이지를 찾을 수 없어요.')
        guessed = mimetypes.guess_type(file)[0] or 'application/octet-stream'
        content_type = f'{guessed}; charset=utf-8' if guessed.startswith('text/') else guessed
        self.respond(200, file.read_bytes(), content_type, 'no-cache',
                     'SAMEORIGIN' if path in {'/privacy.html','/terms.html','/support.html','/delete-account.html'} else 'DENY')

    def session(self, token='', age=0):
        secure = '; Secure' if self.server.secure_cookie else ''
        self.cookie = f'haru={token}; Max-Age={age}; Path=/; HttpOnly; SameSite=Lax{secure}'

    def get_token(self):
        try:
            cookies = SimpleCookie(self.headers.get('Cookie', ''))
        except CookieError:
            return ''
        item = cookies.get('haru')
        token = item.value if item else ''
        return token if re.fullmatch(r'[A-Za-z0-9_-]{43}', token) else ''

    def api(self, db, method, path, params, body):
        token = self.get_token()
        user = None
        now = int(time.time())
        if token:
            user = db.execute(
                'SELECT u.*,s.expires AS session_expires FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.suspended=0',
                (token_digest(token), now),
            ).fetchone()
        if method == 'GET':
            if path == '/api/daily':
                return self.daily(db, params, user)
            if path == '/api/share-info':
                value = os.environ.get('HARU_APP_DOWNLOAD_URL', '')
                link = urlsplit(value)
                allowed = {'apps.apple.com', 'testflight.apple.com', 'play.google.com'}
                return {'download': value if link.scheme == 'https' and link.hostname in allowed else None}
            if path == '/api/weekly':
                return self.weekly_board(db, user, params)
            if path == '/api/me/blocks':
                self.require_user(user)
                rows = db.execute('SELECT u.id,u.name FROM user_blocks b JOIN users u ON u.id=b.blocked_id WHERE b.blocker_id=? ORDER BY u.name', (user['id'],))
                return {'users': [dict(row) for row in rows]}
            if path == '/api/me':
                if user and user['session_expires'] <= now + 7 * 86400:
                    renewed = db.execute(
                        'UPDATE sessions SET expires=? WHERE token=? AND expires>? AND expires<=?',
                        (now + SESSION_AGE, token_digest(token), now, now + 7 * 86400),
                    )
                    if renewed.rowcount:
                        self.session(token, SESSION_AGE)
                return {'user': self.public_user(db,user)}
            match = re.fullmatch(r'/api/quotes/([A-Za-z0-9_-]+)', path)
            if match:
                return self.quote_detail(db, self.quote(db, match[1], user), user)
            if path == '/api/me/comments':
                self.require_user(user)
                comments = db.execute(
                    f"""SELECT c.id,c.text,c.created_at AS createdAt,c.quote_id AS quoteId,q.text AS quote,
                       (SELECT COUNT(*) FROM comment_votes WHERE comment_id=c.id AND value=1) AS up,
                       (SELECT COUNT(*) FROM comment_votes WHERE comment_id=c.id AND value=-1) AS down
                       FROM comments c JOIN quotes q ON q.id=c.quote_id
                       WHERE c.user_id=?1 AND q.hidden=0 AND {VISIBLE_COMMENT} AND {visible_author("q.user_id")} ORDER BY c.created_at DESC,c.id""",
                    (user['id'],),
                )
                return {'comments': [dict(row) for row in comments]}
            if path == '/api/me/submissions':
                self.require_user(user)
                return {'quotes': [self.quote_detail(db, row, user) | {'hidden': bool(row['hidden']), 'day': row['day']}
                    for row in db.execute('SELECT * FROM quotes WHERE user_id=? ORDER BY day DESC', (user['id'],))]}
            admin_quote = re.fullmatch(r'/api/admin/quotes/([A-Za-z0-9_-]+)', path)
            if admin_quote:
                self.require_admin(user)
                quote = db.execute('SELECT * FROM quotes WHERE id=?',
                                   (admin_quote[1],)).fetchone()
                if quote is None:
                    raise APIError(404, '제출 문장을 찾을 수 없어요.')
                return self.quote_detail(db, quote, user, moderating=True) | {'hidden': bool(quote['hidden'])}
            if path == '/api/admin/dashboard':
                self.require_admin(user)
                return self.dashboard(db)
            if path == '/api/admin':
                self.require_admin(user)
                return self.admin_quotes(db)
        if method == 'POST':
            if path in {'/api/signup', '/api/login'}:
                return self.authenticate(db, path, body, token)
            if path == '/api/admin/manage':
                self.require_admin(user)
                return self.manage(db, user, body)
            if path == '/api/logout':
                db.execute('DELETE FROM sessions WHERE token=?', (token_digest(token),))
                self.session()
                return {}
            if path == '/api/me/community-consent':
                self.require_user(user)
                if body.get('version') != TERMS_VERSION:
                    raise APIError(400, '최신 운영정책을 확인해 주세요.')
                db.execute('''INSERT INTO community_consents VALUES(?,?,?) ON CONFLICT(user_id)
                    DO UPDATE SET version=excluded.version,accepted_at=excluded.accepted_at WHERE version<>excluded.version''',
                    (user['id'],TERMS_VERSION,datetime.now(timezone.utc).isoformat()))
                return {'user': self.public_user(db,user)}
            if path == '/api/me/blocks':
                self.require_user(user)
                target = body.get('userId')
                if type(target) is not int or not 0 < target < 2**53:
                    raise APIError(400, '사용자를 확인해 주세요.')
                db.execute('DELETE FROM user_blocks WHERE blocker_id=? AND blocked_id=?', (user['id'],target))
                return {'user': self.public_user(db,user)}
            if path == '/api/quotes':
                self.require_consent(db,user)
                return self.submit_quote(db, user, body)
            match = re.fullmatch(r'/api/(quotes|comments)/([A-Za-z0-9_-]+)/(vote|comments|report|hide|block)', path)
            if match:
                self.require_user(user)
                return self.interact(db, user, match.groups(), body)
        if method == 'DELETE':
            target = re.fullmatch(r'/api/(quotes|comments)/([A-Za-z0-9_-]+)', path)
            if target:
                self.require_user(user)
                table = 'quotes' if target[1] == 'quotes' else 'comments'
                if not db.execute(f'DELETE FROM {table} WHERE id=? AND user_id=?', (target[2], user['id'])).rowcount:
                    raise APIError(404, '삭제할 글을 찾을 수 없어요.')
                return {}
        if method == 'POST' and path == '/api/me/profile':
            self.require_user(user)
            name = normalized(body.get('nickname'), 24, '닉네임을 1~24자로 입력해 주세요.', single_line=True)
            try:
                db.execute('UPDATE users SET login_id=COALESCE(login_id,name),name=? WHERE id=?', (name,user['id']))
            except sqlite3.IntegrityError:
                raise APIError(409, '이미 사용 중인 닉네임이에요.') from None
            db.execute('UPDATE quotes SET author=? WHERE user_id=?', (name,user['id']))
            return {'user': self.public_user(db,db.execute('SELECT * FROM users WHERE id=?', (user['id'],)).fetchone())}
        if method == 'POST' and path == '/api/me/password':
            self.require_user(user)
            if not password_matches(validated_password(body.get('currentPassword'),1),user['password']):
                raise APIError(403, '현재 비밀번호를 확인해 주세요.')
            updated = db.execute('UPDATE users SET password=? WHERE id=? AND password=?',
                (password_hash(validated_password(body.get('password'),6)),user['id'],user['password']))
            if not updated.rowcount:
                raise APIError(409, '비밀번호가 변경됐어요. 다시 시도해 주세요.')
            db.execute('DELETE FROM sessions WHERE user_id=? AND token<>?',(user['id'],token_digest(token)))
            return {}
        if (method, path) in {('DELETE', '/api/me'), ('POST', '/api/delete-account')}:
            external = method == 'POST' and isinstance(body.get('loginId'), str)
            account = user
            if external:
                login_id = normalized(body['loginId'], 24, '아이디를 입력해 주세요.', single_line=True)
                account = db.execute('SELECT * FROM users WHERE login_id=? OR (login_id IS NULL AND name=?) ORDER BY login_id IS NULL LIMIT 1',
                                     (login_id,login_id)).fetchone()
            else:
                self.require_user(user)
            password = validated_password(body.get('password'),1)
            if not password_matches(password, account['password'] if account else '00' * 16 + ':' + '0' * 128) or not account:
                raise APIError(403, '아이디 또는 비밀번호를 확인해 주세요.')
            db.execute('DELETE FROM users WHERE id=?', (account['id'],))
            if not external or (user and user['id'] == account['id']):
                self.session()
            return {}
        raise APIError(404, '요청하신 주소를 찾을 수 없어요.')

    @staticmethod
    def require_user(user):
        if not user:
            raise APIError(401, '로그인 후 이용해 주세요.')

    @classmethod
    def require_consent(cls, db, user):
        cls.require_user(user)
        if not cls.public_user(db,user)['communityConsent']:
            raise APIError(403, '내 정보에서 커뮤니티 운영정책에 동의해 주세요.')

    @staticmethod
    def block(db, user, target):
        if target is None or target == user['id']:
            raise APIError(400, '차단할 수 없는 사용자예요.')
        db.execute('INSERT OR IGNORE INTO user_blocks VALUES(?,?)', (user['id'],target))
        return {'user': Handler.public_user(db,user)}

    @classmethod
    def require_admin(cls, user):
        cls.require_user(user)
        if not user['admin']:
            raise APIError(403, '관리자만 이용할 수 있어요.')

    @staticmethod
    def public_user(db,user):
        if not user:
            return None
        state = db.execute('''SELECT
            EXISTS(SELECT 1 FROM community_consents WHERE user_id=?1 AND version=?2) AS consent,
            EXISTS(SELECT 1 FROM user_blocks WHERE blocker_id=?1) AS blocks''',(user['id'],TERMS_VERSION)).fetchone()
        return {'communityConsent': bool(state['consent']), 'hasBlocks': bool(state['blocks']),
                'name': user['name'], 'loginId': user['login_id'] or user['name'], 'admin': bool(user['admin'])}

    def authenticate(self, db, path, body, token):
        signup = path == '/api/signup'
        login_id = normalized(body.get('loginId', body.get('name')), 24, '아이디를 입력해 주세요.', single_line=True)
        password = validated_password(body.get('password'), 6 if signup else 1)
        if signup:
            if 'loginId' not in body or not re.fullmatch(r'[A-Za-z0-9]{1,24}', login_id):
                raise APIError(400, '아이디는 영문 또는 숫자 1~24자로 입력해 주세요.')
            nickname = normalized(body.get('nickname'), 24, '닉네임을 1~24자로 입력해 주세요.', single_line=True)
            if body.get('communityConsent') != TERMS_VERSION:
                raise APIError(400, '이용약관 및 커뮤니티 운영정책에 동의해 주세요.')
            try:
                inserted = db.execute('''INSERT INTO users(name,password,login_id) SELECT ?,?,?
                    WHERE NOT EXISTS(SELECT 1 FROM users WHERE login_id IS NULL AND name=? COLLATE NOCASE)''',
                    (nickname,password_hash(password),login_id,login_id))
                if not inserted.rowcount:
                    raise sqlite3.IntegrityError()
            except sqlite3.IntegrityError:
                raise APIError(409, '이미 사용 중인 아이디 또는 닉네임이에요.') from None
        user = db.execute('SELECT * FROM users WHERE login_id=? OR (login_id IS NULL AND name=?) ORDER BY login_id IS NULL LIMIT 1',
                          (login_id,login_id)).fetchone()
        if signup:
            db.execute('INSERT INTO community_consents VALUES(?,?,?)',
                       (user['id'],TERMS_VERSION,datetime.now(timezone.utc).isoformat()))
        else:
            stored = user['password'] if user else '0' * 32 + ':' + '0' * 128
            if not password_matches(password, stored) or not user or user['suspended']:
                raise APIError(401, '아이디 또는 비밀번호를 확인해 주세요.')
        now = int(time.time())
        new_token = secrets.token_urlsafe(32)
        db.execute('DELETE FROM sessions WHERE expires<=? OR token=?', (now, token_digest(token)))
        db.execute('INSERT INTO sessions VALUES(?,?,?)', (token_digest(new_token), user['id'], now + SESSION_AGE))
        self.session(new_token, SESSION_AGE)
        return {'user': self.public_user(db,user)}

    @staticmethod
    def quote(db, quote_id, user=None):
        row = db.execute(f"SELECT * FROM quotes q WHERE id=?2 AND hidden=0 AND {visible_author('q.user_id')}",
                         (user['id'] if user else None,quote_id)).fetchone()
        if not row:
            raise APIError(404, '문장을 찾을 수 없어요.')
        return row

    @staticmethod
    def public_quote(row):
        return {key: row[key] for key in ('id', 'text', 'author', 'category')}

    @staticmethod
    def weekly_board(db, user, params):
        now = today()
        start = now - timedelta(days=now.weekday())
        period = params.get('period', ['week'])[0]
        if period == 'month':
            start = now.replace(day=1)
        elif period == 'all':
            start = date.min
        order = 'q.day DESC,q.rowid DESC' if params.get('sort') == ['latest'] else '(up-down) DESC,q.day,q.rowid'
        rows = db.execute(
            f"""SELECT q.id,q.text,q.author,q.category,q.day,
               COUNT(CASE WHEN v.value=1 THEN 1 END) AS up,
               COUNT(CASE WHEN v.value=-1 THEN 1 END) AS down,
               COALESCE(MAX(CASE WHEN v.user_id=?1 THEN v.value END),0) AS vote,
               (SELECT COUNT(*) FROM comments c WHERE c.quote_id=q.id AND {VISIBLE_COMMENT} AND {visible_author('c.user_id')}) AS comments
               FROM quotes q LEFT JOIN quote_votes v ON v.quote_id=q.id
               WHERE q.user_id IS NOT NULL AND q.hidden=0 AND q.day BETWEEN ?2 AND ?3 AND {visible_author('q.user_id')}
               GROUP BY q.id ORDER BY {order} LIMIT 100""",
            (user['id'] if user else None, start.isoformat(), now.isoformat()),
        )
        counts = db.execute(
            f"""SELECT COUNT(CASE WHEN day>=?2 THEN 1 END) AS week,
               COUNT(CASE WHEN day>=?3 THEN 1 END) AS month,COUNT(*) AS "all"
               FROM quotes q WHERE user_id IS NOT NULL AND hidden=0 AND day<=?4 AND {visible_author('q.user_id')}""",
            (user['id'] if user else None,(now - timedelta(days=now.weekday())).isoformat(), now.replace(day=1).isoformat(), now.isoformat()),
        ).fetchone()
        return {'quotes': [dict(row) for row in rows], 'counts': dict(counts)}

    @staticmethod
    def weekly_slate(db, day):
        start = day - timedelta(days=day.weekday())
        key = 'week:' + start.isoformat()
        existing = db.execute('SELECT ids FROM daily WHERE day=?', (key,)).fetchone()
        if existing:
            return json.loads(existing['ids'])
        now = today()
        if start > now - timedelta(days=now.weekday()):
            return []
        db.execute(
            """INSERT OR IGNORE INTO daily(day,ids)
            WITH candidates AS (
        SELECT q.id FROM quotes q JOIN quote_votes v ON v.quote_id=q.id
        WHERE q.user_id IS NOT NULL AND q.hidden=0 AND q.day<?
        GROUP BY q.id HAVING SUM(v.value)>0
        ORDER BY SUM(v.value) DESC,COUNT(CASE WHEN v.value=1 THEN 1 END) DESC,q.id LIMIT 50
      ), exposure AS (
        SELECT json_extract(ids,'$[0]') AS id,MAX(day) AS last_day FROM daily
        WHERE length(day)=10 AND day<? GROUP BY id
      )
      SELECT ?,json_group_array(id) FROM (
        SELECT c.id FROM candidates c LEFT JOIN exposure e ON e.id=c.id
        WHERE e.last_day IS NULL OR e.last_day<?
        ORDER BY e.last_day ASC,random() LIMIT 7
      )""",
            (start.isoformat(), start.isoformat(), key, (start - timedelta(days=28)).isoformat()),
        )
        return json.loads(db.execute('SELECT ids FROM daily WHERE day=?', (key,)).fetchone()['ids'])

    def daily(self, db, params, user=None):
        current = today()
        value = params.get('date', [current.isoformat()])[0]
        if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', value, re.ASCII):
            raise APIError(400, '날짜를 확인해 주세요.')
        try:
            requested = date.fromisoformat(value)
        except ValueError:
            raise APIError(400, '날짜를 확인해 주세요.') from None
        ordinal = (requested - EPOCH).days
        catalog = [row['id'] for row in db.execute(
            'SELECT id FROM quotes WHERE user_id IS NULL ORDER BY id'
        ) if row['id'] not in self.server.archived_seed_ids]
        offset = ordinal % len(catalog) if catalog else 0
        seed_ids = catalog[offset:] + catalog[:offset]
        frozen = db.execute('SELECT ids FROM daily WHERE day=?', (value,)).fetchone()
        if not frozen and requested <= current:
            db.execute('BEGIN IMMEDIATE')
            frozen = db.execute('SELECT ids FROM daily WHERE day=?', (value,)).fetchone()
        if frozen:
            ids = json.loads(frozen['ids'])
        else:
            hidden = {row['id'] for row in db.execute(
                'SELECT id FROM quotes WHERE hidden=1 AND user_id IS NULL'
            )}
            visible_seeds = [quote_id for quote_id in seed_ids if quote_id not in hidden]
            slate = self.weekly_slate(db, requested)
            slot = requested.weekday()
            ids = ([slate[slot]] if slot < len(slate) else []) + visible_seeds[:3]
            ids = ids[:3]
            if requested <= current:
                db.execute('INSERT INTO daily(day, ids) VALUES(?,?)', (value, json.dumps(ids)))
        quotes = []
        for quote_id in dict.fromkeys(ids + seed_ids):
            if quote_id in self.server.archived_seed_ids:
                continue
            row = db.execute(f"SELECT * FROM quotes q WHERE id=?2 AND hidden=0 AND {visible_author('q.user_id')}", (user['id'] if user else None,quote_id)).fetchone()
            if row:
                quotes.append(self.public_quote(row))
                if len(quotes) == 3:
                    break
        return {'quotes': quotes}

    @staticmethod
    def submit_quote(db, user, body):
        maximum = SUBMISSION_RULES['quoteMaxLength']
        text = normalized(body.get('text'), maximum, f'문장을 1~{maximum}자로 입력해 주세요.')
        if text.count('\n') > 2:
            raise APIError(400, '문장은 세 줄까지 입력할 수 있어요.')
        validate_quote_text(text)
        category = body.get('category', '명언')
        if not isinstance(category, str) or category not in CATEGORIES:
            raise APIError(400, '카테고리를 선택해 주세요.')
        quote_id = secrets.token_hex(12)
        try:
            db.execute(
                'INSERT INTO quotes(id,text,author,category,user_id,day) VALUES(?,?,?,?,?,?)',
                (quote_id, text, user['name'], category, user['id'], today().isoformat()),
            )
        except sqlite3.IntegrityError:
            raise APIError(409, '문장은 하루에 한 번 올릴 수 있어요.') from None
        return {'id': quote_id}

    @staticmethod
    def tally(db, table, key, target, user):
        row = db.execute(
            f'''SELECT COUNT(CASE WHEN value=1 THEN 1 END) AS up,
                       COUNT(CASE WHEN value=-1 THEN 1 END) AS down,
                       MAX(CASE WHEN user_id=? THEN value END) AS vote
                FROM {table} WHERE {key}=?''',
            (user['id'] if user else None, target),
        ).fetchone()
        return {'up': row['up'], 'down': row['down'], 'vote': row['vote'] or 0}

    def quote_detail(self, db, quote, user, moderating=False):
        detail = self.public_quote(quote)
        detail['blockable'] = quote['user_id'] is not None and (not user or quote['user_id'] != user['id'])
        detail['owned'] = bool(user and quote['user_id'] == user['id'])
        detail.update(self.tally(db, 'quote_votes', 'quote_id', quote['id'], user))
        rows = db.execute(
            f'''SELECT c.id,c.text,u.name AS author,c.created_at AS createdAt,c.user_id
               FROM comments c JOIN users u ON u.id=c.user_id
               WHERE c.quote_id=?2 AND (?3 OR ({VISIBLE_COMMENT} AND {visible_author('c.user_id')})) ORDER BY c.created_at,c.id''', (user['id'] if user else None,quote['id'],int(moderating))
        )
        detail['comments'] = [
            {key:row[key] for key in row.keys() if key != 'user_id'}
            | {'owned':bool(user and row['user_id'] == user['id'])}
            | self.tally(db, 'comment_votes', 'comment_id', row['id'], user)
            for row in rows
        ]
        return detail

    def interact(self, db, user, parts, body):
        kind, target, action = parts
        if kind == 'comments':
            if action not in {'vote', 'report', 'block'}:
                raise APIError(404, '요청하신 주소를 찾을 수 없어요.')
            comment = db.execute(f'SELECT quote_id,user_id FROM comments c WHERE id=? AND {VISIBLE_COMMENT}', (target,)).fetchone()
            if not comment:
                raise APIError(404, '댓글을 찾을 수 없어요.')
            self.quote(db, comment['quote_id'],user)
            if action == 'block':
                return self.block(db,user,comment['user_id'])
            if not db.execute(f"SELECT id FROM comments c WHERE id=?2 AND {visible_author('c.user_id')}", (user['id'],target)).fetchone():
                raise APIError(404, '댓글을 찾을 수 없어요.')
            if action == 'vote':
                return self.vote(db, 'comment_votes', 'comment_id', target, user, body)
            reason = normalized(body.get('reason'), 400, '신고 이유를 1~400자로 입력해 주세요.')
            db.execute(
                '''INSERT INTO comment_reports(comment_id,user_id,reason) VALUES(?,?,?)
                   ON CONFLICT(comment_id,user_id) DO UPDATE SET reason=excluded.reason,reviewed=0''',
                (target, user['id'], reason),
            )
            return {}

        if action == 'hide':
            self.require_admin(user)
            if db.execute('UPDATE quotes SET hidden=1 WHERE id=?', (target,)).rowcount == 0:
                raise APIError(404, '문장을 찾을 수 없어요.')
            return {}
        if action == 'block':
            return self.block(db,user,self.quote(db,target)['user_id'])
        self.quote(db, target,user)
        if action == 'vote':
            self.weekly_slate(db, today())
            return self.vote(db, 'quote_votes', 'quote_id', target, user, body)
        if action == 'comments':
            self.require_consent(db,user)
            text = normalized(body.get('text'), 400, '댓글을 1~400자로 입력해 주세요.')
            validate_quote_text(text)
            comment_id = secrets.token_hex(12)
            db.execute(
                'INSERT INTO comments VALUES(?,?,?,?,?)',
                (comment_id, target, user['id'], text, datetime.now(timezone.utc).isoformat()),
            )
            return {'id': comment_id}
        reason = normalized(body.get('reason'), 400, '신고 이유를 1~400자로 입력해 주세요.')
        db.execute(
            '''INSERT INTO reports(quote_id,user_id,reason) VALUES(?,?,?)
               ON CONFLICT(quote_id,user_id) DO UPDATE SET reason=excluded.reason, reviewed=0''',
            (target, user['id'], reason),
        )
        return {}

    def vote(self, db, table, key, target, user, body):
        value = body.get('value')
        if type(value) is not int or value not in {-1, 0, 1}:
            raise APIError(400, '반응을 확인해 주세요.')
        if value:
            db.execute(
                f'''INSERT INTO {table} VALUES(?,?,?)
                    ON CONFLICT({key},user_id) DO UPDATE SET value=excluded.value''',
                (target, user['id'], value),
            )
        else:
            db.execute(f'DELETE FROM {table} WHERE {key}=? AND user_id=?', (target, user['id']))
        return self.tally(db, table, key, target, user)

    def dashboard(self, db):
        day = today().isoformat()
        daily = self.daily(db, {})['quotes']
        members = [dict(row) for row in db.execute(
            'SELECT id,name,admin,suspended FROM users ORDER BY id DESC')]
        quotes = [self.public_quote(row) | self.tally(db, 'quote_votes', 'quote_id', row['id'], None)
                  | {'day': row['day'], 'hidden': bool(row['hidden']), 'seed': row['user_id'] is None, 'commentCount': row['commentCount']}
                  for row in db.execute('SELECT *, (SELECT COUNT(*) FROM comments WHERE quote_id=quotes.id) AS commentCount FROM quotes ORDER BY day DESC,id')]
        comments = [dict(row) for row in db.execute("""SELECT c.id,c.text,c.created_at AS createdAt,u.name AS author,q.id AS quoteId,q.text AS quote,
      q.hidden AS quoteHidden, EXISTS(SELECT 1 FROM hidden_comments h WHERE h.comment_id=c.id) AS hidden,
      (SELECT COUNT(*) FROM comment_votes WHERE comment_id=c.id AND value=1) AS up,
      (SELECT COUNT(*) FROM comment_votes WHERE comment_id=c.id AND value=-1) AS down
      FROM comments c JOIN users u ON u.id=c.user_id JOIN quotes q ON q.id=c.quote_id
      ORDER BY c.created_at DESC,c.id DESC LIMIT 200""")]
        reports = [dict(row) for row in db.execute(
            """SELECT r.quote_id,r.user_id,r.reason,r.reviewed,u.name AS reporter,q.text,q.hidden,NULL AS comment_id
               FROM reports r JOIN users u ON r.user_id=u.id JOIN quotes q ON r.quote_id=q.id
               UNION ALL
               SELECT q.id,r.user_id,r.reason,r.reviewed,u.name,c.text,(q.hidden OR EXISTS(SELECT 1 FROM hidden_comments h WHERE h.comment_id=c.id)),c.id
               FROM comment_reports r JOIN users u ON r.user_id=u.id
               JOIN comments c ON c.id=r.comment_id JOIN quotes q ON q.id=c.quote_id
               ORDER BY 4,1,2""")]
        metrics = {'회원': len(members), '오늘 제출': sum(q['day'] == day for q in quotes),
                   '전체 댓글': db.execute('SELECT COUNT(*) FROM comments').fetchone()[0],
                   '전체 반응': db.execute('SELECT (SELECT COUNT(*) FROM quote_votes)+(SELECT COUNT(*) FROM comment_votes)').fetchone()[0],
                   '미처리 신고': sum(not r['reviewed'] and not r['hidden'] for r in reports)}
        return {'day': day, 'daily': daily, 'members': members, 'quotes': quotes, 'comments': comments, 'reports': reports,
                'metrics': metrics, 'queue': self.admin_quotes(db)['quotes']}

    def manage(self, db, user, body):
        action = body.get('action')
        target = body.get('id')
        if action == 'member':
            if type(target) is not int or type(body.get('suspended')) is not bool:
                raise APIError(400, '회원과 상태를 확인해 주세요.')
            changed = db.execute('UPDATE users SET suspended=? WHERE id=? AND admin=0',
                                 (body['suspended'], target)).rowcount
            if not changed:
                raise APIError(400, '이 회원의 상태를 변경할 수 없어요.')
            if body['suspended']:
                db.execute('DELETE FROM sessions WHERE user_id=?', (target,))
        elif action == 'visibility' and isinstance(target, str) and type(body.get('hidden')) is bool:
            db.execute('UPDATE quotes SET hidden=? WHERE id=?', (body['hidden'], target))
        elif action == 'review' and isinstance(target, str) and type(body.get('reporter')) is int:
            db.execute('UPDATE reports SET reviewed=1 WHERE quote_id=? AND user_id=?', (target, body['reporter']))
        elif action == 'hide-comment' and isinstance(target, str):
            db.execute('INSERT OR IGNORE INTO hidden_comments SELECT id FROM comments WHERE id=?', (target,))
            db.execute('UPDATE comment_reports SET reviewed=1 WHERE comment_id=?', (target,))
        elif action == 'restore-comment' and isinstance(target, str):
            db.execute('DELETE FROM hidden_comments WHERE comment_id=?', (target,))
        elif action == 'review-comment' and isinstance(target, str) and type(body.get('reporter')) is int:
            db.execute('UPDATE comment_reports SET reviewed=1 WHERE comment_id=? AND user_id=?', (target, body['reporter']))
        elif action in ('line-breaks', 'edit-daily-text') and isinstance(target, str):
            text = normalized(body.get('text'), 400, '문장을 1~400자로 입력해 주세요.').replace('\r\n', '\n').replace('\r', '\n')
            quote = db.execute('SELECT text FROM quotes WHERE id=?', (target,)).fetchone()
            if quote is None:
                raise APIError(404, '문장을 찾을 수 없어요.')
            if action == 'edit-daily-text' and body.get('originalText') != quote['text']:
                raise APIError(409, '문장이 변경됐어요. 새로고침한 뒤 다시 시도해 주세요.')
            if action == 'line-breaks' and ''.join(text.split()) != ''.join(unicodedata.normalize('NFC', quote['text']).split()):
                raise APIError(400, '문장 내용은 그대로 두고 줄바꿈만 바꿔 주세요.')
            if not db.execute('UPDATE quotes SET text=? WHERE id=? AND text=?',
                              (text, target, quote['text'])).rowcount:
                raise APIError(409, '문장이 변경됐어요. 새로고침한 뒤 다시 시도해 주세요.')
        elif action == 'seed':
            text = normalized(body.get('text'), 48, '문장을 1~48자로 입력해 주세요.').replace('\r\n', '\n').replace('\r', '\n')
            author = normalized(body.get('author'), 48, '출처를 입력해 주세요.', single_line=True)
            category = body.get('category')
            if not isinstance(category, str) or category not in CATEGORIES:
                raise APIError(400, '분류를 선택해 주세요.')
            if target is None:
                db.execute('INSERT INTO quotes(id,text,author,category) VALUES(?,?,?,?)',
                           ('seed-' + secrets.token_hex(12), text, author, category))
            elif isinstance(target, str):
                if not db.execute('UPDATE quotes SET text=?,author=?,category=? WHERE id=? AND user_id IS NULL',
                                  (text, author, category, target)).rowcount:
                    raise APIError(404, '기본 문장을 찾을 수 없어요.')
            else:
                raise APIError(400, '문장 ID를 확인해 주세요.')
        else:
            raise APIError(400, '관리 작업을 확인해 주세요.')
        return {}

    def admin_quotes(self, db):
        rows = db.execute(
            '''WITH votes AS (
                   SELECT quote_id, COUNT(CASE WHEN value=1 THEN 1 END) AS up,
                          COUNT(CASE WHEN value=-1 THEN 1 END) AS down
                   FROM quote_votes GROUP BY quote_id
               ), review AS (
                   SELECT q.*, COALESCE(votes.up, 0) AS up, COALESCE(votes.down, 0) AS down,
                          (SELECT COUNT(*) FROM reports r WHERE r.quote_id=q.id AND r.reviewed=0) AS reports
                   FROM quotes q LEFT JOIN votes ON votes.quote_id=q.id
                   WHERE q.hidden=0
               )
               SELECT * FROM review
               WHERE reports>0 OR (down>=3 AND down>=2*up AND down-up>=3)
               ORDER BY (reports>0) DESC, reports DESC, (down-up) DESC, day DESC, id'''
        )
        quotes = []
        for row in rows:
            reasons = db.execute('SELECT reason FROM reports WHERE quote_id=? AND reviewed=0 ORDER BY user_id', (row['id'],))
            quotes.append(
                self.public_quote(row) | {'up': row['up'], 'down': row['down'], 'vote': 0}
                | {'reports': row['reports'], 'reportReasons': [report['reason'] for report in reasons],
                   'hidden': False}
            )
        return {'quotes': quotes}


def main():
    parser = argparse.ArgumentParser(description='Run the Haru community server.')
    parser.add_argument('--grant-admin', metavar='NAME', help='grant admin access to an existing account and exit')
    args = parser.parse_args()
    database = Path(os.environ.get('HARU_DB', Path(__file__).with_name('haru.sqlite3')))
    if args.grant_admin:
        if not database.is_file():
            parser.error('Start the server and register the account first.')
        name = unicodedata.normalize('NFC', args.grant_admin).strip()
        with closing(connect(database)) as db, db:
            if db.execute('UPDATE users SET admin=1 WHERE name=?', (name,)).rowcount != 1:
                parser.error('Account not found.')
        print(f'Administrator access granted to {name}.')
        return

    host = os.environ.get('HARU_HOST', '127.0.0.1')
    port = int(os.environ.get('HARU_PORT', '8000'))
    secure = os.environ.get('HARU_SECURE_COOKIE', '0') == '1'
    with CommunityServer((host, port), database, ROOT / 'shared/seeds.json', ROOT / 'web', secure) as server:
        print(f'Haru is listening at http://{host}:{server.server_port}', flush=True)
        server.serve_forever()


if __name__ == '__main__':
    main()
