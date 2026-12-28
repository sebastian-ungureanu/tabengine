import React, { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';

export interface StudioSelectOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

export interface StudioSelectGroup {
  label: string;
  options: readonly StudioSelectOption[];
}

export interface StudioSelectProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options?: readonly StudioSelectOption[];
  groups?: readonly StudioSelectGroup[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  size?: 'default' | 'compact';
  minMenuWidth?: number;
  align?: 'left' | 'right';
}

const SUPPORTS_MANUAL_POPOVER =
  typeof window !== 'undefined' &&
  typeof HTMLElement !== 'undefined' &&
  'showPopover' in HTMLElement.prototype;

interface FlatOptionItem {
  option: StudioSelectOption;
  flatIndex: number;
}

export const StudioSelect = memo(({
  id,
  value,
  onChange,
  options,
  groups,
  placeholder = 'Select…',
  disabled = false,
  className = '',
  ariaLabel,
  ariaLabelledBy,
  size = 'default',
  minMenuWidth,
  align = 'left'
}: StudioSelectProps) => {
  const generatedId = useId();
  const listboxId = `${generatedId}-listbox`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const optionButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});

  const { flatOptions, groupedSections } = useMemo(() => {
    const flat: FlatOptionItem[] = [];
    const sections: Array<{ label: string | null; items: FlatOptionItem[] }> = [];

    if (options && options.length > 0) {
      const items: FlatOptionItem[] = options.map(opt => {
        const entry = { option: opt, flatIndex: flat.length };
        flat.push(entry);
        return entry;
      });
      sections.push({ label: null, items });
    }

    if (groups && groups.length > 0) {
      for (const group of groups) {
        if (group.options.length === 0) continue;
        const items: FlatOptionItem[] = group.options.map(opt => {
          const entry = { option: opt, flatIndex: flat.length };
          flat.push(entry);
          return entry;
        });
        sections.push({ label: group.label, items });
      }
    }

    return { flatOptions: flat, groupedSections: sections };
  }, [options, groups]);

  const selectedEntry = useMemo(
    () => flatOptions.find(item => item.option.value === value) ?? null,
    [flatOptions, value]
  );

  const closeMenu = useCallback((returnFocus = false) => {
    setIsOpen(false);
    if (returnFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  const updateMenuPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;

    const rect = trigger.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const edgePad = 8;
    const gap = 5;

    const preferredMin = minMenuWidth ?? (size === 'compact' ? 96 : 168);
    const width = Math.min(Math.max(rect.width, preferredMin), viewportW - edgePad * 2);

    let left = align === 'right' ? rect.right - width : rect.left;
    left = Math.max(edgePad, Math.min(left, viewportW - width - edgePad));

    const spaceBelow = viewportH - rect.bottom - edgePad - gap;
    const spaceAbove = rect.top - edgePad - gap;
    const openUpward = spaceBelow < 185 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(112, Math.min(290, openUpward ? spaceAbove : spaceBelow));

    const nextStyle: React.CSSProperties = {
      position: 'fixed',
      left: `${Math.round(left)}px`,
      width: `${Math.round(width)}px`,
      '--studio-select-list-max-h': `${Math.round(maxHeight)}px`
    } as React.CSSProperties;

    if (openUpward) {
      nextStyle.bottom = `${Math.round(viewportH - rect.top + gap)}px`;
      nextStyle.top = 'auto';
    } else {
      nextStyle.top = `${Math.round(rect.bottom + gap)}px`;
      nextStyle.bottom = 'auto';
    }

    setMenuStyle(nextStyle);
  }, [align, minMenuWidth, size]);

  const openMenu = useCallback(() => {
    if (disabled || flatOptions.length === 0) return;
    const initialIdx = selectedEntry
      ? selectedEntry.flatIndex
      : flatOptions.findIndex(item => !item.option.disabled);
    setHighlightedIndex(initialIdx);
    updateMenuPosition();
    setIsOpen(true);
  }, [disabled, flatOptions, selectedEntry, updateMenuPosition]);

  const toggleMenu = useCallback(() => {
    if (isOpen) {
      closeMenu();
    } else {
      openMenu();
    }
  }, [closeMenu, isOpen, openMenu]);

  const selectIndex = useCallback((flatIndex: number) => {
    const entry = flatOptions[flatIndex];
    if (!entry || entry.option.disabled) return;
    closeMenu(true);
    if (entry.option.value !== value) {
      onChange(entry.option.value);
    }
  }, [closeMenu, flatOptions, onChange, value]);

  const moveHighlight = useCallback((delta: number) => {
    if (flatOptions.length === 0) return;
    setHighlightedIndex(prev => {
      const start = prev >= 0 ? prev : (delta > 0 ? -1 : flatOptions.length);
      for (let step = 1; step <= flatOptions.length; step++) {
        const candidate = (start + delta * step + flatOptions.length * 10) % flatOptions.length;
        if (!flatOptions[candidate].option.disabled) {
          optionButtonRefs.current[candidate]?.scrollIntoView({ block: 'nearest' });
          return candidate;
        }
      }
      return prev;
    });
  }, [flatOptions]);

  // Show/hide top-layer popover & scroll active option into view
  useLayoutEffect(() => {
    const menuEl = menuRef.current as (HTMLDivElement & {
      showPopover?: () => void;
      hidePopover?: () => void;
      matches: (selector: string) => boolean;
    }) | null;
    if (!menuEl) return;

    if (isOpen) {
      updateMenuPosition();
      if (SUPPORTS_MANUAL_POPOVER) {
        try {
          if (!menuEl.matches(':popover-open')) {
            menuEl.showPopover?.();
          }
        } catch {
          // Fallback to fixed positioning
        }
      }
      const targetIdx = selectedEntry?.flatIndex ?? 0;
      const targetBtn = optionButtonRefs.current[targetIdx];
      if (targetBtn) {
        targetBtn.scrollIntoView({ block: 'nearest' });
      }
    } else if (SUPPORTS_MANUAL_POPOVER) {
      try {
        if (menuEl.matches(':popover-open')) {
          menuEl.hidePopover?.();
        }
      } catch {
        // Ignore if already closed
      }
    }
  }, [isOpen, selectedEntry, updateMenuPosition]);

  // Dismiss on outside pointerdown, Escape, scroll outside menu, or resize
  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      closeMenu();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        event.stopPropagation();
        moveHighlight(1);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopPropagation();
        moveHighlight(-1);
      } else if (event.key === 'Home') {
        event.preventDefault();
        event.stopPropagation();
        const first = flatOptions.findIndex(item => !item.option.disabled);
        if (first >= 0) {
          setHighlightedIndex(first);
          optionButtonRefs.current[first]?.scrollIntoView({ block: 'nearest' });
        }
      } else if (event.key === 'End') {
        event.preventDefault();
        event.stopPropagation();
        for (let i = flatOptions.length - 1; i >= 0; i--) {
          if (!flatOptions[i].option.disabled) {
            setHighlightedIndex(i);
            optionButtonRefs.current[i]?.scrollIntoView({ block: 'nearest' });
            break;
          }
        }
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        event.stopPropagation();
        if (highlightedIndex >= 0) {
          selectIndex(highlightedIndex);
        }
      } else if (event.key === 'Tab') {
        closeMenu();
      }
    };

    const handleScroll = (event: Event) => {
      const target = event.target as Node | null;
      if (target && menuRef.current?.contains(target)) return;
      updateMenuPosition();
    };

    const handleResize = () => updateMenuPosition();

    document.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleResize);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleResize);
    };
  }, [closeMenu, flatOptions, highlightedIndex, isOpen, moveHighlight, selectIndex, updateMenuPosition]);

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!isOpen && (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      openMenu();
    }
  };

  const popoverAttr = SUPPORTS_MANUAL_POPOVER
    ? ({ popover: 'manual' } as Record<string, string>)
    : undefined;

  return (
    <div className={`studio-select studio-select-${size} ${isOpen ? 'open' : ''} ${className}`.trim()}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className={`studio-select-trigger ${isOpen ? 'open' : ''}`}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        onClick={toggleMenu}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className="studio-select-value">
          {selectedEntry ? selectedEntry.option.label : placeholder}
        </span>
        <svg className="studio-select-chevron" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4.5 6.25 8 9.75l3.5-3.5" />
        </svg>
      </button>

      {isOpen && (
        <div
          ref={menuRef}
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel}
          className={`studio-select-popover studio-select-popover-${size}`}
          style={menuStyle}
          onClick={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.preventDefault()}
          {...popoverAttr}
        >
          <div className="studio-select-list">
            {groupedSections.map((section, sIdx) => (
              <div className="studio-select-group" key={section.label ?? `flat-${sIdx}`}>
                {section.label && (
                  <div className="studio-select-group-label">{section.label}</div>
                )}
                {section.items.map(({ option, flatIndex }) => {
                  const isSelected = option.value === value;
                  const isHighlighted = flatIndex === highlightedIndex;
                  return (
                    <button
                      key={`${section.label ?? 'opt'}-${option.value}`}
                      ref={(node) => {
                        optionButtonRefs.current[flatIndex] = node;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={option.disabled}
                      className={[
                        'studio-select-option',
                        isSelected ? 'active' : '',
                        isHighlighted ? 'highlighted' : ''
                      ].filter(Boolean).join(' ')}
                      onMouseEnter={() => setHighlightedIndex(flatIndex)}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        selectIndex(flatIndex);
                      }}
                    >
                      <span className="studio-select-option-copy">
                        <strong>{option.label}</strong>
                        {option.description && <small>{option.description}</small>}
                      </span>
                      {isSelected && <span className="studio-select-check" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
});

StudioSelect.displayName = 'StudioSelect';

export default StudioSelect;
