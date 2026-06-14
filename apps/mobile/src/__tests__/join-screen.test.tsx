import { render, screen } from '@testing-library/react-native';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { JoinScreen } from '../screens/join-screen';

/**
 * A placeholder feature screen renders standalone with its i18n strings + the
 * RHF/Zod form input. Proves the screen + form pattern compiles and mounts
 * without the full navigation tree.
 */
describe('JoinScreen', () => {
  it('renders the title, description and the join input', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <JoinScreen />
      </I18nextProvider>,
    );
    expect(screen.getByText('Join a meeting')).toBeTruthy();
    expect(
      screen.getByText('Enter a join link or code to join a session.'),
    ).toBeTruthy();
    expect(screen.getByPlaceholderText('Join link or code')).toBeTruthy();
  });
});
