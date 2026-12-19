<script>
  // The mission editor's 逻辑 tab: the checks for logic known to go wrong
  // (with one-click fixes), the triggers by category, and the picked
  // trigger as event → conditions → actions cards, each explained, with its
  // values editable in place; waits can be added, actions moved or removed.
  // Every change is one edit of the file's text (onedit), saved by the
  // editor as a new version.
  import { toast } from "svelte-sonner";
  import { flatTriggers, missionLogic, addParamValue, addWaitAtEnd, addWaitBefore, moveItem, removeItem, removeParam, setEnabled, setParam, setTriggerProp } from "@potato-cup/shared/mission-triggers.js";
  import { fixAllChecks, fixCheck } from "@potato-cup/shared/mission-checks.js";
  import { LOGIC_OVERVIEW, PARAM_DOCS, TYPE_DOCS, docText } from "@potato-cup/shared/mission-docs.js";
  import { i18n } from "#lib/i18n/locale.svelte.js";
  import { SECTION_LABELS, checkText, fixText, paramRows, triggerKey } from "#lib/vehicles/mission-editor.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import AlertTriangleIcon from "@lucide/svelte/icons/alert-triangle";
  import WrenchIcon from "@lucide/svelte/icons/wrench";
  import ClockPlusIcon from "@lucide/svelte/icons/clock-plus";
  import ArrowUpIcon from "@lucide/svelte/icons/arrow-up";
  import ArrowDownIcon from "@lucide/svelte/icons/arrow-down";
  import Trash2Icon from "@lucide/svelte/icons/trash-2";
  import XIcon from "@lucide/svelte/icons/x";
  import PlusIcon from "@lucide/svelte/icons/plus";
  import MapIcon from "@lucide/svelte/icons/map";

  /** @type {{ text: string, checks: any[], onedit: (text: string, label: string) => void, onshowarea?: (name: string) => void }} */
  let { text, checks, onedit, onshowarea = undefined } = $props();

  const logic = $derived(missionLogic(text));
  const all = $derived(flatTriggers(logic));
  const names = $derived(new Set(all.map((t) => t.name)));
  let query = $state("");
  let onlyProblems = $state(false);
  let pickedKey = $state("");
  const problemKeys = $derived(new Set(checks.map((c) => [...c.path, c.trigger].join("/"))));
  const list = $derived(
    all.filter((t) => (!query.trim() || t.name.toLowerCase().includes(query.trim().toLowerCase()) || t.path.join("/").toLowerCase().includes(query.trim().toLowerCase())) && (!onlyProblems || problemKeys.has(triggerKey(t)))),
  );
  const picked = $derived(all.find((t) => triggerKey(t) === pickedKey) || null);
  const fixable = $derived(checks.filter((c) => c.fix));
  const en = $derived(i18n.locale === "en");

  /** Groups of the list by category path, for headings. */
  const grouped = $derived.by(() => {
    const out = [];
    for (const t of list) {
      const path = t.path.join(" / ");
      if (!out.length || out[out.length - 1].path !== path) out.push({ path, items: [] });
      out[out.length - 1].items.push(t);
    }
    return out;
  });

  function edit(fn, label) {
    try {
      const next = fn(text);
      if (next !== text) onedit(next, label);
    } catch (e) {
      toast.error(e.message);
    }
  }
  const fix = (c) => edit((t) => fixCheck(t, c.id), `修复：${c.trigger}`);
  const fixAll = () => edit(fixAllChecks, `修复 ${fixable.length} 个逻辑问题`);
  function show(name) {
    const t = all.find((x) => x.name === name);
    if (t) {
      pickedKey = triggerKey(t);
      query = "";
      onlyProblems = false;
    }
  }

  function setValue(p, raw, label) {
    let value = raw;
    if (p.type === "i" || p.type === "r") {
      if (raw === "" || !Number.isFinite(Number(raw))) return toast.error("请填写数字");
      value = Number(raw);
    }
    edit((t) => setParam(t, p.at, value), label);
  }
  const editable = (type) => ["t", "i", "r", "b"].includes(type);
  const isAreaKey = (item, key) => key === "area" || (key === "target" && /^mission(MarkAs|IsZone)|unitWhenInArea/.test(item.type));
  const typeDoc = (section, type) => docText(TYPE_DOCS[section === "else_actions" ? "actions" : section]?.[type], i18n.locale);
</script>

{#if !logic}
  <p class="text-sm text-loss">文件读不出来，请在「原文」里修改，或者恢复一个旧版本。</p>
{:else}
  <div class="space-y-3">
    {#if checks.length}
      <div class="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="flex items-center gap-1.5 text-sm font-bold"><AlertTriangleIcon class="size-4 text-amber-600" />发现 {checks.length} 个可能的问题</p>
          {#if fixable.length}<Button size="sm" onclick={fixAll}><WrenchIcon class="size-3.5" />全部修复（{fixable.length}）</Button>{/if}
        </div>
        <ul class="space-y-1">
          {#each checks as c (c.id)}
            <li class="flex flex-wrap items-center gap-2 text-small">
              <span class="min-w-0 flex-1 {c.level === 'info' ? 'text-muted-foreground' : ''}">{checkText(c)}</span>
              <Button size="sm" variant="ghost" onclick={() => show(c.trigger)}>查看</Button>
              {#if c.fix}<Button size="sm" variant="outline" onclick={() => fix(c)} title={fixText(c)}>修复</Button>{/if}
            </li>
          {/each}
        </ul>
        <p class="text-small text-muted-foreground">这些检查来自回合制决斗图的重生问题：回到重生界面和开始下一回合之间要留出时间，否则被击落的玩家可能没有重生点。修复只改相关的几行，保存前可以在「原文」里核对。</p>
      </div>
    {:else}
      <p class="rounded-lg border border-border px-3 py-2 text-small text-win">逻辑检查没有发现问题</p>
    {/if}

    <details class="rounded-lg border border-border px-3 py-2 text-small text-muted-foreground">
      <summary class="cursor-pointer font-semibold">触发器怎么工作</summary>
      <p class="mt-1.5 leading-relaxed" data-no-i18n>{docText(LOGIC_OVERVIEW, i18n.locale)}</p>
    </details>

    <div class="grid gap-3 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <aside class="space-y-2">
        <input class="field w-full" bind:value={query} placeholder="搜索触发器" />
        <label class="flex items-center gap-1.5 text-small text-muted-foreground"><input type="checkbox" class="size-3.5 accent-primary" bind:checked={onlyProblems} />只看有问题的</label>
        <div class="max-h-[32rem] space-y-2 overflow-y-auto pr-1">
          {#each grouped as g, i (i)}
            <div>
              {#if g.path}<p class="mb-0.5 truncate px-2 text-small font-semibold text-muted-foreground" data-no-i18n>{g.path}</p>{/if}
              <ul>
                {#each g.items as t (triggerKey(t))}
                  <li>
                    <button type="button" class="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-small hover:bg-muted {pickedKey === triggerKey(t) ? 'bg-muted font-semibold' : ''}" onclick={() => (pickedKey = triggerKey(t))}>
                      <span class="size-1.5 shrink-0 rounded-full {t.enabled ? 'bg-win' : 'bg-muted-foreground/40'}" title={t.enabled ? "开启" : "关闭（等别的触发器开启）"}></span>
                      <span class="truncate font-mono {t.enabled ? '' : 'text-muted-foreground'}" data-no-i18n>{t.name}</span>
                      {#if problemKeys.has(triggerKey(t))}<AlertTriangleIcon class="ml-auto size-3.5 shrink-0 text-amber-600" />{/if}
                    </button>
                  </li>
                {/each}
              </ul>
            </div>
          {:else}
            <p class="px-2 text-small text-muted-foreground">没有触发器</p>
          {/each}
        </div>
        {#if logic.variables.length}
          <details class="rounded-lg border border-border px-2 py-1.5">
            <summary class="cursor-pointer text-small font-semibold text-muted-foreground">变量（{logic.variables.length}）</summary>
            <ul class="mt-1 space-y-1">
              {#each logic.variables as v (v.at)}
                <li class="flex items-center gap-2 text-small">
                  <span class="min-w-0 flex-1 truncate font-mono" data-no-i18n>{v.name}</span>
                  {#if v.type === "b"}
                    <input type="checkbox" class="size-3.5 accent-primary" checked={v.value} onchange={(e) => edit((t) => setParam(t, v.at, e.currentTarget.checked), `修改变量 ${v.name}`)} />
                  {:else if editable(v.type)}
                    <input class="field-compact w-24" type={v.type === "t" ? "text" : "number"} step="any" value={v.value} onchange={(e) => setValue(v, e.currentTarget.value, `修改变量 ${v.name}`)} />
                  {:else}
                    <span class="font-mono text-muted-foreground" data-no-i18n>{v.value}</span>
                  {/if}
                </li>
              {/each}
            </ul>
          </details>
        {/if}
      </aside>

      <div class="min-w-0">
        {#if !picked}
          <p class="rounded-lg border border-dashed border-border p-4 text-small text-muted-foreground">在左边选一个触发器，查看它的事件、条件和动作。</p>
        {:else}
          {@const t = picked}
          <div class="space-y-3 rounded-lg border border-border p-3">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div class="min-w-0">
                <p class="truncate font-mono text-base font-bold" data-no-i18n>{t.name}</p>
                {#if t.path.length}<p class="truncate text-small text-muted-foreground" data-no-i18n>{t.path.join(" / ")}</p>{/if}
                {#if t.comments}<p class="text-small text-muted-foreground" data-no-i18n>{t.comments}</p>{/if}
              </div>
              <label class="flex items-center gap-1.5 text-sm font-semibold">
                <input type="checkbox" class="size-4 accent-primary" checked={t.ownEnabled} onchange={(e) => edit((x) => setEnabled(x, t.at, e.currentTarget.checked), `${e.currentTarget.checked ? "开启" : "关闭"} ${t.name}`)} />开始时开启
              </label>
            </div>
            {#if t.ownEnabled && !t.enabled}<p class="text-small text-muted-foreground">它所在的分类是关闭的，所以它也不会运行。</p>{/if}
            <div class="flex flex-wrap gap-x-4 gap-y-1.5 text-small">
              <label class="flex items-center gap-1.5">
                <span class="font-semibold text-muted-foreground">条件</span>
                <select class="field-compact cursor-pointer" value={t.conditionsType} onchange={(e) => edit((x) => setTriggerProp(x, t.at, "conditionsType", e.currentTarget.value), `修改 ${t.name}`)}>
                  <option value="ALL">全部满足</option>
                  <option value="ANY">任一满足</option>
                  {#if !["ALL", "ANY"].includes(t.conditionsType)}<option value={t.conditionsType}>{t.conditionsType}</option>{/if}
                </select>
              </label>
              <span><span class="font-semibold text-muted-foreground">动作</span> {t.actionsType === "PERFORM_ONE_BY_ONE" ? "依次执行" : t.actionsType}</span>
              <label class="flex items-center gap-1.5" title={docText(PARAM_DOCS.enableAfterComplete, i18n.locale)}>
                <input type="checkbox" class="size-3.5 accent-primary" checked={t.enableAfterComplete} onchange={(e) => edit((x) => setTriggerProp(x, t.at, "enableAfterComplete", e.currentTarget.checked), `修改 ${t.name}`)} />运行后保持开启（可以再次触发）
              </label>
            </div>

            {#each ["events", "conditions", "actions", "else_actions"] as section (section)}
              {@const items = t[section]}
              {#if items.length || section === "actions"}
                <div class="space-y-1.5">
                  <div class="flex items-center justify-between gap-2">
                    <p class="text-small font-bold">{SECTION_LABELS[section]}{#if section === "conditions" && items.length > 1}（{t.conditionsType === "ANY" ? "任一满足" : "全部满足"}）{/if}</p>
                    {#if section === "actions" || section === "else_actions"}
                      <Button size="sm" variant="ghost" onclick={() => edit((x) => addWaitAtEnd(x, t.at, section, 1), `${t.name} 加等待`)}><PlusIcon class="size-3.5" />等待</Button>
                    {/if}
                  </div>
                  {#each items as item, i (item.at)}
                    {@const doc = typeDoc(section, item.type)}
                    {@const forced = item.type === "playerForceMoveToRespawnScreen"}
                    <div class="rounded-md border px-2.5 py-2 {item.type === 'wait' ? 'border-dashed border-border bg-muted/40' : forced ? 'border-amber-500/50' : 'border-border'}">
                      <div class="flex items-start gap-2">
                        {#if section === "actions" || section === "else_actions"}<span class="mt-0.5 w-5 shrink-0 text-right text-small text-muted-foreground num">{i + 1}</span>{/if}
                        <div class="min-w-0 flex-1">
                          <p class="font-mono text-sm font-semibold" data-no-i18n>{item.type}</p>
                          {#if doc}<p class="text-small text-muted-foreground" data-no-i18n>{doc}</p>{/if}
                        </div>
                        {#if section !== "events"}
                          <div class="flex shrink-0 items-center">
                            {#if section === "actions" || section === "else_actions"}
                              <button type="button" class="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" title="在前面加等待 1 秒" onclick={() => edit((x) => addWaitBefore(x, item.at, 1), `${t.name} 加等待`)}><ClockPlusIcon class="size-3.5" /></button>
                              <button type="button" class="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30" title="上移" disabled={i === 0} onclick={() => edit((x) => moveItem(x, item.at, -1), `${t.name} 调整顺序`)}><ArrowUpIcon class="size-3.5" /></button>
                              <button type="button" class="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30" title="下移" disabled={i === items.length - 1} onclick={() => edit((x) => moveItem(x, item.at, 1), `${t.name} 调整顺序`)}><ArrowDownIcon class="size-3.5" /></button>
                            {/if}
                            <button type="button" class="rounded p-1 text-muted-foreground hover:bg-loss/10 hover:text-loss" title="删除" onclick={() => edit((x) => removeItem(x, item.at), `${t.name} 删除 ${item.type}`)}><Trash2Icon class="size-3.5" /></button>
                          </div>
                        {/if}
                      </div>
                      {#if item.params.length}
                        <div class="mt-1.5 grid gap-x-3 gap-y-1 sm:grid-cols-2 {section === 'actions' || section === 'else_actions' ? 'pl-7' : ''}">
                          {#each paramRows(item.params) as row (row.key)}
                            {@const help = docText(PARAM_DOCS[row.key], i18n.locale)}
                            <div class="flex min-w-0 items-start gap-2 {row.values.length > 1 || row.type === 't' ? 'sm:col-span-2' : ''}">
                              <span class="w-36 shrink-0 truncate pt-1 font-mono text-small text-muted-foreground" title={help || row.key} data-no-i18n>{row.key}</span>
                              <div class="flex min-w-0 flex-1 flex-wrap items-center gap-1">
                                {#each row.values as p (p.at)}
                                  {#if p.type === "b"}
                                    <input type="checkbox" class="size-3.5 accent-primary" checked={p.value} onchange={(e) => edit((x) => setParam(x, p.at, e.currentTarget.checked), `修改 ${t.name}`)} />
                                  {:else if editable(p.type) && !p.key.includes(".")}
                                    <span class="inline-flex min-w-0 items-center">
                                      <input class="field-compact {p.type === 't' ? 'w-52 max-w-full' : 'w-24'} font-mono" type={p.type === "t" ? "text" : "number"} step="any" value={p.value} onchange={(e) => setValue(p, e.currentTarget.value, `修改 ${t.name}`)} spellcheck="false" />
                                      {#if p.type === "t" && names.has(p.value) && p.value !== t.name}
                                        <button type="button" class="ml-0.5 rounded px-1 text-small font-semibold text-brand-ink hover:bg-muted" title="查看这个触发器" onclick={() => show(p.value)}>→</button>
                                      {:else if p.type === "t" && onshowarea && isAreaKey(item, p.key) && p.value}
                                        <button type="button" class="ml-0.5 rounded p-1 text-brand-ink hover:bg-muted" title="在地图上查看" onclick={() => onshowarea(p.value)}><MapIcon class="size-3.5" /></button>
                                      {/if}
                                      {#if row.values.length > 1}
                                        <button type="button" class="rounded p-0.5 text-muted-foreground hover:text-loss" title="去掉这一项" onclick={() => edit((x) => removeParam(x, p.at), `修改 ${t.name}`)}><XIcon class="size-3" /></button>
                                      {/if}
                                    </span>
                                  {:else}
                                    <span class="pt-1 font-mono text-small text-muted-foreground" data-no-i18n>{p.raw}</span>
                                  {/if}
                                {/each}
                                {#if row.key === "target" && row.type === "t"}
                                  <button type="button" class="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" title="再加一个对象" onclick={() => edit((x) => addParamValue(x, item.at, "target", "t", ""), `修改 ${t.name}`)}><PlusIcon class="size-3" /></button>
                                {/if}
                              </div>
                            </div>
                          {/each}
                        </div>
                      {/if}
                    </div>
                  {:else}
                    <p class="text-small text-muted-foreground">（没有）</p>
                  {/each}
                </div>
              {/if}
            {/each}
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}
