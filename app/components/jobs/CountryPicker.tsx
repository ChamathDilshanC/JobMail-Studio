'use client';

import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { COUNTRIES, countryName } from '@/lib/jobs/places';
import { MAX_COUNTRIES } from '@/lib/jobs/types';
import { Check, X } from 'lucide-react';

interface CountryPickerProps {
  value: string[];
  onChange: (countries: string[]) => void;
}

export function CountryPicker({ value, onChange }: CountryPickerProps) {
  const full = value.length >= MAX_COUNTRIES;
  const remove = (code: string) => onChange(value.filter(item => item !== code));

  return (
    <div>
      {value.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-2" aria-label="Chosen countries">
          {value.map(code => (
            <li
              key={code}
              className="inline-flex items-center gap-1 rounded-full bg-primary/10 py-1 pl-3 pr-1 text-sm font-medium text-primary"
            >
              {countryName(code)}
              <button
                type="button"
                onClick={() => remove(code)}
                aria-label={`Remove ${countryName(code)}`}
                className="rounded-full p-1 hover:bg-primary/15"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Command className="h-auto rounded-xl border border-input">
        <CommandInput placeholder="Find a country" aria-label="Find a country" />
        <CommandList className="max-h-40 p-1">
          <CommandEmpty>No country found.</CommandEmpty>
          {COUNTRIES.map(({ code, name }) => {
            const selected = value.includes(code);
            return (
              <CommandItem
                key={code}
                value={name}
                disabled={full && !selected}
                onSelect={() => (selected ? remove(code) : onChange(value.concat(code)))}
              >
                {name}
                {selected && <Check className="ml-auto h-4 w-4 text-primary" />}
              </CommandItem>
            );
          })}
        </CommandList>
      </Command>
      <p className="mt-1.5 text-xs text-muted-foreground">
        {value.length} of {MAX_COUNTRIES} countries chosen.
      </p>
    </div>
  );
}
