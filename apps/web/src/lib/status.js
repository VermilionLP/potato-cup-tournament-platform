/**
 * One colour per tournament stage, used by the hero badge, the lobby cards and the
 * stage stepper. Before this each place invented its own: the hero was always teal, the
 * lobby used a 10% wash, and the stepper painted the finished stage green.
 */
export const STATUS_STYLE = {
  voting: {
    label: "时间投票",
    badge: "border-transparent bg-cyan-600 text-white",
    dot: "bg-cyan-600 text-white border-cyan-600",
    text: "text-cyan-600 dark:text-cyan-400",
  },
  registration: {
    label: "选手报名",
    badge: "border-transparent bg-sky-600 text-white",
    dot: "bg-sky-600 text-white border-sky-600",
    text: "text-sky-600 dark:text-sky-400",
  },
  in_progress: {
    label: "比赛进行中",
    badge: "border-transparent bg-amber-500 text-black",
    dot: "bg-amber-500 text-black border-amber-500",
    text: "text-amber-600 dark:text-amber-400",
  },
  completed: {
    label: "赛事结束",
    badge: "border-transparent bg-emerald-600 text-white",
    dot: "bg-emerald-600 text-white border-emerald-600",
    text: "text-emerald-600 dark:text-emerald-400",
  },
};

export const STATUS_FALLBACK = {
  label: "—",
  badge: "border-border bg-muted text-muted-foreground",
  dot: "bg-muted text-muted-foreground border-border",
  text: "text-muted-foreground",
};

export function statusStyle(status) {
  return STATUS_STYLE[status] || STATUS_FALLBACK;
}
