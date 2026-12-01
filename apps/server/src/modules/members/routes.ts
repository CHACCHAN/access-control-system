import { memberCreateSchema, memberMergeSchema, memberUpdateSchema } from "@acs/contracts";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import { type MembersService, MergeError, UpstreamMemberError } from "./types";

const idParam = zValidator("param", z.object({ id: z.uuid() }));
const notFound = { error: "その人は見つかりません" };

/** 上流 API のメンバーを変えようとした・まとめられない組み合わせなら 409 にする */
async function guardUpstream<T>(run: () => Promise<T>) {
  try {
    return { ok: true as const, value: await run() };
  } catch (error) {
    if (error instanceof UpstreamMemberError || error instanceof MergeError) {
      return { ok: false as const, error: error.message };
    }
    throw error;
  }
}

export function membersRoutes(members: MembersService) {
  return (
    new Hono()
      .get("/", async (c) => c.json(await members.list()))
      .post("/", zValidator("json", memberCreateSchema), async (c) =>
        c.json(await members.create(c.req.valid("json").name), 201),
      )
      .patch("/:id", idParam, zValidator("json", memberUpdateSchema), async (c) => {
        const result = await guardUpstream(() =>
          members.rename(c.req.valid("param").id, c.req.valid("json").name),
        );
        if (!result.ok) return c.json({ error: result.error }, 409);
        return result.value ? c.json(result.value, 200) : c.json(notFound, 404);
      })
      // この端末のメンバーを上流のメンバーにまとめる。応答はまとめた先
      .post("/:id/merge", idParam, zValidator("json", memberMergeSchema), async (c) => {
        const result = await guardUpstream(() =>
          members.merge(c.req.valid("param").id, c.req.valid("json").into),
        );
        if (!result.ok) return c.json({ error: result.error }, 409);
        return result.value ? c.json(result.value, 200) : c.json(notFound, 404);
      })
      .delete("/:id", idParam, async (c) => {
        const result = await guardUpstream(() => members.remove(c.req.valid("param").id));
        if (!result.ok) return c.json({ error: result.error }, 409);
        return result.value ? c.body(null, 204) : c.json(notFound, 404);
      })
  );
}
