import type { ChatGit } from "../chat-git.js";
import { ChatGitError } from "../chat-git.js";
import type { RouteHandler } from "../router.js";
import { readJson } from "./utils.js";

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);

/** `POST /v1/chat-git/:op` — worktree, commits, delegated, merge, discard, reap for a LotusBot child on this machine (#397). */
export function chatGitHandler(chatGit: ChatGit): RouteHandler {
  return async (req, res, params) => {
    const reply = (status: number, body: unknown): void => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const body = (await readJson<Record<string, unknown>>(req).catch(() => undefined)) ?? {};
    const need = (key: string): string => {
      const value = text(body[key]);
      if (value === undefined) throw new ChatGitError(400, `${key} is required`);
      return value;
    };
    try {
      switch (params["op"]) {
        case "worktree":
          return reply(200, await chatGit.worktree(need("repo"), need("title")));
        case "commits":
          return reply(200, { count: await chatGit.commitsSince(need("cwd"), need("base")) });
        case "delegated":
          return reply(200, await chatGit.delegated(need("cwd")));
        case "merge":
          return reply(200, await chatGit.merge(need("cwd")));
        case "discard":
          return reply(200, await chatGit.discard(need("cwd")));
        case "reap":
          return reply(200, await chatGit.reap(need("cwd")));
        default:
          return reply(404, { ok: false, error: `unknown chat-git op "${params["op"] ?? ""}"` });
      }
    } catch (err) {
      if (err instanceof ChatGitError) return reply(err.status, { ok: false, error: err.message });
      throw err;
    }
  };
}
