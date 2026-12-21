import { useState } from "react";
import { api } from "../api";
import { ago } from "../lib/format";
import { useAction, useData } from "../lib/useData";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import { useToast } from "./Toast";
import { Button, Empty, SkeletonRows } from "./ui";

export function DonorNotificationsBell() {
  const [open, setOpen] = useState(false);
  const { busy, run } = useAction();
  const toast = useToast();
  const { data, error, loading, reload } = useData(
    () => (api.listNotifications ? api.listNotifications() : Promise.resolve({ notifications: [], unreadCount: 0 })),
    [],
  );

  if (!api.listNotifications) return null;

  const notifications = data?.notifications ?? [];
  const unreadCount = data?.unreadCount ?? 0;

  return (
    <>
      <button
        type="button"
        className="round-btn"
        aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "Notifications"}
        onClick={() => {
          setOpen(true);
          reload();
        }}
        style={{ position: "relative" }}
      >
        <Icon name="bell" size={18} />
        {unreadCount > 0 && (
          <span
            className="pill small tone-blue"
            style={{ position: "absolute", top: -4, right: -6, minWidth: 18, padding: "0 5px", fontSize: 11 }}
          >
            {unreadCount}
          </span>
        )}
      </button>

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title="Notifications"
        subtitle={unreadCount > 0 ? `${unreadCount} unread update${unreadCount === 1 ? "" : "s"}` : "You're all caught up"}
        footer={
          unreadCount > 0 && api.markAllNotificationsRead ? (
            <Button
              variant="tinted"
              busy={busy === "read-all"}
              onClick={() =>
                run("read-all", () => api.markAllNotificationsRead!()).then(() =>
                  toast.show({ tone: "success", title: "All notifications marked as read" }),
                )
              }
            >
              Mark all as read
            </Button>
          ) : null
        }
      >
        {loading && !data ? (
          <SkeletonRows n={3} />
        ) : error && !data ? (
          <Empty
            icon="alert"
            title="Couldn't load notifications"
            body={error.message}
            action={
              <Button variant="tinted" onClick={reload}>
                Retry
              </Button>
            }
          />
        ) : notifications.length === 0 ? (
          <Empty icon="bell" title="No notifications yet" body="Updates about your donations, matches and pickups will appear here." />
        ) : (
          <div className="group">
            {notifications.map((n) => (
              <div className="row" key={n.notificationId}>
                <span className={`glyph ${n.isRead ? "tone-gray-bg" : "tone-blue-bg"}`}>
                  <Icon name="bell" size={16} />
                </span>
                <span className="row-main">
                  <span className="row-title">
                    {n.title}{" "}
                    <span className={`pill small ${n.isRead ? "tone-gray" : "tone-blue"}`}>
                      {n.isRead ? "Read" : "Unread"}
                    </span>
                  </span>
                  <span className="row-sub">{n.message}</span>
                  <span className="row-sub">{ago(n.createdAt)}</span>
                </span>
                {!n.isRead && api.markNotificationRead && (
                  <Button
                    variant="plain"
                    className="btn-small"
                    busy={busy === "read-" + n.notificationId}
                    onClick={() => run("read-" + n.notificationId, () => api.markNotificationRead!(n.notificationId))}
                  >
                    Mark read
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </Sheet>
    </>
  );
}
