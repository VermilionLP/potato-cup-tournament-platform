#!/usr/bin/env bash
# 只读导出：每场比赛的管理员操作次数，以及结果由谁落定。
# 用法（在网站服务器上）：bash /home/admin/suck/scripts/export-match-ops.sh [输出目录，默认当前目录]
# 生成 match-ops.csv（每场一行）和 event-ops.csv（每个赛事一行）。
# 只统计操作日志完整覆盖的赛事：对阵是在日志启用之后生成的，且不是导入的历史赛事。
# 「谁填报」「怎么生效」取自 match_settlements（迁移 075）；在那之前的比赛没有这项记录，
# 只按操作日志推算，「结果来源」一列会标明。
set -euo pipefail
TARGET="${TARGET:-/home/admin/suck}"
OUT="$(cd "${1:-.}" && pwd)"
if [ -z "${DATABASE_URL:-}" ]; then
  DATABASE_URL=$(grep -E '^[[:space:]]*DATABASE_URL[[:space:]]*=' "$TARGET/apps/api/.env" | tail -1 \
    | sed -E 's/^[^=]*=[[:space:]]*//; s/^"(.*)"[[:space:]]*$/\1/; s/^'"'"'(.*)'"'"'[[:space:]]*$/\1/')
fi
[ -n "$DATABASE_URL" ] || { echo "找不到 DATABASE_URL"; exit 1; }

# 迁移 075 还没部署时没有这张表：用一个空的代替，全部按日志推算。
if [ "$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atqc "SELECT to_regclass('axsuck.match_settlements') IS NOT NULL")" = t ]; then
  SETTLEMENTS="SELECT DISTINCT ON (match_id) match_id, reported_by, settled_by FROM axsuck.match_settlements ORDER BY match_id, id DESC"
else
  SETTLEMENTS="SELECT NULL::int AS match_id, NULL::text AS reported_by, NULL::text AS settled_by WHERE FALSE"
fi

PGOPTIONS='-c default_transaction_read_only=on -c client_encoding=UTF8' \
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q > "$OUT/match-ops.csv" <<SQL
COPY (
WITH settled AS (
  $SETTLEMENTS
), covered AS (
  SELECT t.id, t.name FROM axsuck.tournaments t
  WHERE t.source_url IS NULL
    AND (SELECT MIN(m.created_at) FROM axsuck.matches m WHERE m.tournament_id = t.id) >= (SELECT MIN(at) FROM axsuck.admin_log)
    AND NOT EXISTS (SELECT 1 FROM axsuck.admin_log l WHERE l.tournament_id = t.id AND l.action = 'event.import')
), ops AS (
  SELECT m.id AS match_id,
    COUNT(l.id) AS total,
    COUNT(l.id) FILTER (WHERE l.action IN ('match.result', 'match.score')) AS score,
    COUNT(l.id) FILTER (WHERE l.action = 'match.walkover') AS walkover,
    COUNT(l.id) FILTER (WHERE l.action = 'match.report_confirm') AS confirm,
    COUNT(l.id) FILTER (WHERE l.action = 'match.rollback') AS rollback,
    COUNT(l.id) FILTER (WHERE l.action = 'match.lobby_open') AS lobby_open,
    MAX(l.id) FILTER (WHERE l.action IN ('match.result', 'match.walkover', 'match.report_confirm')) AS last_settle,
    MAX(l.id) FILTER (WHERE l.action = 'match.rollback') AS last_rollback
  FROM axsuck.matches m
  JOIN covered c ON c.id = m.tournament_id
  LEFT JOIN axsuck.admin_log l ON l.match_id = m.id AND l.tournament_id = m.tournament_id
  GROUP BY m.id
)
SELECT c.name AS "赛事", m.id AS "比赛ID", m.player1_id AS "选手1", m.player2_id AS "选手2",
  m.status AS "状态",
  o.total AS "管理员操作总次数", o.score AS "录入或改分", o.walkover AS "判弃权",
  o.confirm AS "确认选手上报", o.rollback AS "回退", o.lobby_open AS "一键开房",
  CASE WHEN m.status = 'pending' THEN '' ELSE
    CASE s.reported_by WHEN 'admin' THEN '管理员' WHEN 'player' THEN '选手' WHEN 'bot' THEN '开房机器人' WHEN 'system' THEN '系统' ELSE '没有记录' END
  END AS "谁填报",
  CASE
    WHEN m.status = 'pending' THEN '未结束'
    WHEN s.settled_by = 'admin' THEN '管理员'
    WHEN s.settled_by = 'player' THEN '对手确认'
    WHEN s.settled_by = 'timer' THEN '到时自动生效'
    WHEN s.settled_by = 'system' THEN '系统自动判弃权'
    WHEN o.last_settle > COALESCE(o.last_rollback, 0) THEN '管理员'
    WHEN m.status = 'walkover' THEN '系统自动判弃权'
    ELSE '选手确认或到时自动生效'
  END AS "怎么生效",
  CASE WHEN m.status = 'pending' THEN '' WHEN s.match_id IS NULL THEN '按日志推算' ELSE '记录' END AS "结果来源",
  (SELECT COUNT(*) FROM axsuck.push_match_notices n WHERE n.match_id = m.id AND n.kind LIKE 'ready:%') AS "自动开赛通知次数",
  (SELECT COUNT(*) FROM axsuck.match_lobbies b, jsonb_array_elements(b.results) r
    WHERE b.match_id = m.id AND jsonb_typeof(r->'result') = 'object') AS "机器人读到结果的局数"
FROM axsuck.matches m
JOIN covered c ON c.id = m.tournament_id
JOIN ops o ON o.match_id = m.id
LEFT JOIN settled s ON s.match_id = m.id
WHERE m.player1_id IS NOT NULL AND m.player2_id IS NOT NULL
ORDER BY c.name, m.id
) TO STDOUT WITH (FORMAT csv, HEADER);
SQL

PGOPTIONS='-c default_transaction_read_only=on -c client_encoding=UTF8' \
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q > "$OUT/event-ops.csv" <<'SQL'
COPY (
SELECT l.tournament_id AS "赛事ID", MAX(l.tournament_name) AS "赛事",
  MIN(l.at) AS "第一条记录", MAX(l.at) AS "最后一条记录",
  COUNT(*) AS "管理员操作总次数",
  COUNT(*) FILTER (WHERE l.match_id IS NOT NULL) AS "其中针对单场比赛",
  COUNT(*) FILTER (WHERE l.match_id IS NULL) AS "其中针对整个赛事",
  COUNT(DISTINCT l.actor) AS "参与的管理员人数"
FROM axsuck.admin_log l
WHERE l.tournament_id IS NOT NULL
GROUP BY l.tournament_id ORDER BY MIN(l.at)
) TO STDOUT WITH (FORMAT csv, HEADER);
SQL
# 加 BOM，Excel 直接打开不会乱码
sed -i '1s/^/\xEF\xBB\xBF/' "$OUT/match-ops.csv" "$OUT/event-ops.csv"
echo "已生成 $OUT/match-ops.csv 和 $OUT/event-ops.csv"
