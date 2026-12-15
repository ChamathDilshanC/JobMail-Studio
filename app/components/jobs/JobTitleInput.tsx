'use client';

import { Input } from '@/components/ui/input';
import { fetchTitles, suggestTitles } from '@/lib/jobs/titleSuggestions';
import { cn } from '@/lib/utils';
import { useEffect, useId, useState } from 'react';

interface JobTitleInputProps {
  value: string;
  label: string;
  placeholder?: string;
  disabled?: boolean;
  /** Titles already saved, which are not suggested again. */
  taken: string[];
  onChange: (value: string) => void;
  /** The user chose a suggestion. */
  onPick: (title: string) => void;
  /** Enter was pressed without choosing a suggestion. */
  onEnter?: () => void;
  onBlur?: () => void;
}

/** A job title field that suggests titles while the user types. */
export function JobTitleInput({
  value,
  label,
  placeholder,
  disabled,
  taken,
  onChange,
  onPick,
  onEnter,
  onBlur,
}: JobTitleInputProps) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [fromApi, setFromApi] = useState<string[]>([]);

  useEffect(() => {
    setFromApi([]);
    if (!open || value.trim().length < 2) return;
    let current = true;
    const timer = setTimeout(() => {
      fetchTitles(value).then(titles => {
        if (current) setFromApi(titles);
      });
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [open, value]);

  const suggestions = open ? suggestTitles(value, fromApi, taken) : [];
  const expanded = suggestions.length > 0;
  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const pick = (title: string) => {
    close();
    onPick(title);
  };

  return (
    <div className="relative flex-1">
      <Input
        value={value}
        maxLength={80}
        disabled={disabled}
        placeholder={placeholder}
        autoComplete="off"
        role="combobox"
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
        onChange={event => {
          setOpen(true);
          setActive(-1);
          onChange(event.target.value);
        }}
        onBlur={() => {
          close();
          onBlur?.();
        }}
        onKeyDown={event => {
          if (event.key === 'Enter' && expanded && active >= 0) {
            event.preventDefault();
            pick(suggestions[active]);
          } else if (event.key === 'Enter' && onEnter && value.trim()) {
            event.preventDefault();
            close();
            onEnter();
          } else if (event.key === 'Escape' && expanded) {
            event.preventDefault();
            close();
          } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && expanded) {
            event.preventDefault();
            const step = event.key === 'ArrowDown' ? 1 : -1;
            const from = active < 0 && step < 0 ? 0 : active;
            setActive((from + step + suggestions.length) % suggestions.length);
          }
        }}
      />
      <ul
        id={listId}
        role="listbox"
        aria-label="Suggested job titles"
        hidden={!expanded}
        className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-xl border border-input bg-popover p-1 text-popover-foreground shadow-lg"
      >
        {suggestions.map((title, index) => (
          <li
            key={title}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === active}
            ref={index === active ? row => row?.scrollIntoView({ block: 'nearest' }) : undefined}
            // Keep the focus in the field, so the click is not lost.
            onMouseDown={event => event.preventDefault()}
            onMouseEnter={() => setActive(index)}
            onClick={() => pick(title)}
            className={cn(
              'cursor-pointer rounded-lg px-3 py-2 text-sm',
              index === active && 'bg-primary/10 text-primary'
            )}
          >
            {title}
          </li>
        ))}
      </ul>
    </div>
  );
}
