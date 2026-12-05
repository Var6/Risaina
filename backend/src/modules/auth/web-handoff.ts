import { ObjectId } from 'mongodb';
import type { AppContext } from '../../app-context.js';
import type { WebHandoffDoc } from '../../db/types.js';
import { randomToken, sha256Hex } from '../../lib/crypto.js';
import { errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { toUserDto } from '../shared/dto.js';
import type { TokensDto, UserDto } from '../shared/schemas.js';
import { AuthService, type SessionMeta } from './service.js';

/** How long a handoff code works. The app opens the browser at once, so a minute is plenty. */
export const WEB_HANDOFF_TTL_MS = 60_000;
/** Open (unused, unexpired) codes one account may hold at a time. */
export const WEB_HANDOFF_MAX_OPEN = 5;
/** 32 random bytes, base64url without padding: always 43 characters. */
const CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * App → website handoff (stage 2 contract). The signed-in app asks for a one-minute, single-use code and
 * opens `risaina.app/auth/handoff?code=…`; the website exchanges it server-side for a NEW session of its
 * own. The app's session is untouched, and only the code's SHA-256 is stored.
 */
export class WebHandoffService {
  private readonly auth: AuthService;

  constructor(private readonly ctx: AppContext) {
    this.auth = new AuthService(ctx);
  }

  async create(userId: string): Promise<{ code: string; expiresAt: string }> {
    const now = this.ctx.now();
    const uid = new ObjectId(userId);
    const user = await this.ctx.db.users.findOne({ _id: uid, deletedAt: null }, { projection: { _id: 1 } });
    if (!user) throw errors.unauthorized('Account no longer exists');

    const open = await this.ctx.db.webHandoffs
      .find({ userId: uid, usedAt: null, expiresAt: { $gt: now } }, { projection: { expiresAt: 1 } })
      .sort({ expiresAt: 1 })
      .toArray();
    if (open.length >= WEB_HANDOFF_MAX_OPEN) {
      const oldest = open[0]!.expiresAt.getTime();
      throw errors.rateLimited(
        (oldest - now.getTime()) / 1000,
        'Too many open sign-in links; try again in a minute',
      );
    }

    const code = randomToken(32);
    const doc: WebHandoffDoc = {
      _id: newId(),
      userId: uid,
      codeHash: sha256Hex(code),
      expiresAt: new Date(now.getTime() + WEB_HANDOFF_TTL_MS),
      usedAt: null,
      createdAt: now,
    };
    await this.ctx.db.webHandoffs.insertOne(doc);
    return { code, expiresAt: doc.expiresAt.toISOString() };
  }

  /**
   * Consumes the code atomically (only one exchange can ever win) and starts a new session for the web.
   * Unknown, used, expired or malformed codes, and codes of a deleted account, all give 400 invalid_code.
   */
  async exchange(rawCode: string, meta: SessionMeta): Promise<{ user: UserDto; tokens: TokensDto }> {
    const code = rawCode.trim();
    if (!CODE_PATTERN.test(code)) throw errors.invalidCode();
    const now = this.ctx.now();
    const consumed = await this.ctx.db.webHandoffs.findOneAndUpdate(
      { codeHash: sha256Hex(code), usedAt: null, expiresAt: { $gt: now } },
      { $set: { usedAt: now } },
      { returnDocument: 'after' },
    );
    if (!consumed) throw errors.invalidCode();
    const user = await this.ctx.db.users.findOne({ _id: consumed.userId, deletedAt: null });
    if (!user) throw errors.invalidCode();
    const tokens = await this.auth.startSession(user._id, meta);
    return { user: toUserDto(user), tokens };
  }
}
