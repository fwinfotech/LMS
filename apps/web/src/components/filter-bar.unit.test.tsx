// @vitest-environment jsdom
import { emptyFilter, type FilterState } from '@novaflow/view-blocks';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import { FilterBar } from './filter-bar';

/** A controlled host so we can observe state transitions through the FilterBar. */
function Host({ initial = emptyFilter() }: { initial?: FilterState }) {
  const [collection, setCollection] = useState<'tasks' | 'epics' | 'docs' | 'goals' | 'people' | 'teams'>('tasks');
  const [filters, setFilters] = useState<FilterState>(initial);
  return (
    <>
      <FilterBar collection={collection} onCollectionChange={setCollection} filters={filters} onFiltersChange={setFilters} />
      <output data-testid="state">{JSON.stringify({ collection, filters })}</output>
    </>
  );
}

const state = () => JSON.parse(screen.getByTestId('state').textContent ?? '{}');

describe('FilterBar', () => {
  it('switches the collection', () => {
    render(<Host />);
    fireEvent.change(screen.getByLabelText('Collection'), { target: { value: 'epics' } });
    expect(state().collection).toBe('epics');
  });

  it('adds a predicate chip', () => {
    render(<Host />);
    fireEvent.change(screen.getByLabelText('Field'), { target: { value: 'status' } });
    fireEvent.change(screen.getByLabelText('Operator'), { target: { value: 'eq' } });
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'open' } });
    fireEvent.click(screen.getByText('Add filter'));
    expect(state().filters.predicates).toEqual([{ field: 'status', op: 'eq', value: 'open' }]);
    expect(screen.getByText(/status eq open/)).toBeTruthy();
  });

  it('removes a predicate chip', () => {
    render(<Host initial={{ predicates: [{ field: 'status', op: 'eq', value: 'open' }] }} />);
    fireEvent.click(screen.getByLabelText('Remove filter status'));
    expect(state().filters.predicates).toEqual([]);
  });

  it('updates the free-text box', () => {
    render(<Host />);
    fireEvent.change(screen.getByLabelText('Search text'), { target: { value: 'roadmap' } });
    expect(state().filters.text).toBe('roadmap');
  });
});
