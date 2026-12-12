import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { Button } from '../ui/Button';
import type { OverflowAction, OverflowActionId } from '../../utils/routeDetailActions';

export interface OverflowMenuProps {
  items: OverflowAction[];
  onSelect: (id: OverflowActionId) => void;
  /** Open above the button (bottom sheet) or below it (side column). */
  placement: 'up' | 'down';
}

/**
 * "More" button with every secondary action for the route in one menu.
 * Keyboard: arrows move, Escape closes and returns focus to the button.
 */
export function OverflowMenu({ items, onSelect, placement }: OverflowMenuProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    enabledItems(menuRef.current)[0]?.focus();
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  };

  const onMenuKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    const list = enabledItems(menuRef.current);
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      list[(i + 1) % list.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      list[(i - 1 + list.length) % list.length]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      list[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      list[list.length - 1]?.focus();
    } else if (e.key === 'Tab') {
      close(false);
    }
  };

  return (
    <div className="rd-menu-wrap" ref={wrapRef}>
      <Button
        ref={buttonRef}
        variant="secondary"
        aria-label="More actions"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
        icon={<MoreHorizontal size={20} />}
      />
      {open && (
        <ul
          id={menuId}
          ref={menuRef}
          role="menu"
          aria-label="More actions"
          className="rd-menu"
          data-placement={placement}
          onKeyDown={onMenuKeyDown}
        >
          {items.map((item, index) => {
            const newGroup = index > 0 && items[index - 1].group !== item.group;
            return (
              <Fragment key={item.id}>
                {newGroup && <li role="separator" className="rd-menu__sep" />}
                <li role="none">
                  <button
                    type="button"
                    role="menuitem"
                    className="rd-menu__item"
                    data-action={item.id}
                    data-danger={item.danger ? 'true' : undefined}
                    disabled={item.disabled}
                    onClick={() => {
                      close(false);
                      onSelect(item.id);
                    }}
                  >
                    <span>{item.label}</span>
                    {item.reason && <span className="rd-menu__reason">{item.reason}</span>}
                  </button>
                </li>
              </Fragment>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function enabledItems(menu: HTMLElement | null): HTMLButtonElement[] {
  return Array.from(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []);
}