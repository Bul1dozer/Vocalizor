import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import AppLayout from './AppLayout';

function renderWithRouter(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<AppLayout />}>
          <Route index element={<div>Pitch Monitor</div>} />
          <Route path="calibrate" element={<div>Calibration</div>} />
          <Route path="profile" element={<div>Profile</div>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

describe('AppLayout', () => {
  it('renders the outlet content', () => {
    renderWithRouter('/');
    expect(screen.getAllByText('Pitch Monitor').length).toBeGreaterThanOrEqual(1);
  });

  it('renders navigation items', () => {
    renderWithRouter('/');
    expect(screen.getByRole('link', { name: 'Calibration' })).toBeInTheDocument();
  });

  it('every navigation link has an accessible name even when the text label is hidden on small screens', () => {
    renderWithRouter('/');
    const nav = screen.getByRole('navigation', { name: 'Main' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((l) => l.getAttribute('aria-label'))).toEqual(['Pitch Monitor', 'Calibration', 'Analytics', 'Choir', 'Training', 'Profile']);
  });

  it('marks the current page for assistive technology', () => {
    renderWithRouter('/calibrate');
    expect(screen.getByRole('link', { name: 'Calibration' })).toHaveAttribute('aria-current', 'page');
  });

  it('offers a skip link that targets the main landmark', () => {
    renderWithRouter('/');
    expect(screen.getByText('Skip to content')).toHaveAttribute('href', '#main');
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main');
  });

  it('renders theme toggle', () => {
    renderWithRouter('/');
    expect(screen.getByRole('button', { name: /toggle theme/i })).toBeInTheDocument();
  });

  it('renders header with the product name (renamed from the template name "Voice Profile")', () => {
    renderWithRouter('/');
    expect(screen.getByText('Vocalizor')).toBeInTheDocument();
    expect(screen.queryByText('Voice Profile')).toBeNull();
  });
});
