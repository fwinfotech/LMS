import { useEffect, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { z } from '@repo/shared';
import {
  useHostJoin,
  useParticipantJoin,
  useResolveJoin,
} from '../../hooks/use-join';
import { ApiErrorText, FieldErrorText } from '../../components/api-error-text';
import { formatDateTime } from '../../lib/app-config';
import { extractJoinToken } from '../../lib/join-token';
import type { JoinStackParamList } from '../../navigation/types';

/**
 * Feature 002 — join-by-link entry. Accepts a join token from a deep link (route
 * params) or by pasting a link/token, resolves it to the meeting state WITHOUT
 * admitting, then: a PARTICIPANT joins with a display name only (no account) and
 * is routed to the lobby; a HOST link exchanges for a host-scoped session and is
 * routed to the lobby too. Invalid / revoked / expired / out-of-window links are
 * refused with a typed, announced explanation. Mirrors apps/web's JoinPage.
 */
const nameSchema = z.object({
  displayName: z.string().min(1, { message: 'name_required' }),
});
type NameFormValues = z.infer<typeof nameSchema>;

type Nav = NativeStackNavigationProp<JoinStackParamList, 'JoinEntry'>;

export function JoinEntryScreen() {
  const { t, i18n } = useTranslation();
  const navigation = useNavigation<Nav>();
  const route = useRoute<RouteProp<JoinStackParamList, 'JoinEntry'>>();

  const [linkInput, setLinkInput] = useState(route.params?.token ?? '');
  const [token, setToken] = useState<string | null>(route.params?.token ?? null);

  const resolved = useResolveJoin(token);
  const participant = useParticipantJoin();
  const host = useHostJoin();

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<NameFormValues>({
    resolver: zodResolver(nameSchema),
    defaultValues: { displayName: '' },
  });

  // On a successful participant join, route to the lobby (the guest token is
  // already stored by the mutation). Navigation is a side effect — run it once.
  const participantJoined = participant.isSuccess;
  useEffect(() => {
    if (participantJoined && token !== null) {
      navigation.navigate('Lobby', { token });
    }
  }, [participantJoined, token, navigation]);

  // ── Entry: paste a link / token ──────────────────────────────────────────
  if (token === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('join.title')}
        </Text>
        <Text style={styles.body}>{t('join.description')}</Text>
        <TextInput
          style={styles.input}
          placeholder={t('join.placeholder')}
          accessibilityLabel={t('join.placeholder')}
          autoCapitalize="none"
          autoCorrect={false}
          value={linkInput}
          onChangeText={setLinkInput}
        />
        <Pressable
          style={styles.button}
          accessibilityRole="button"
          accessibilityState={{ disabled: extractJoinToken(linkInput) === null }}
          disabled={extractJoinToken(linkInput) === null}
          onPress={() => setToken(extractJoinToken(linkInput))}
        >
          <Text style={styles.buttonText}>{t('join.resolve')}</Text>
        </Pressable>
      </View>
    );
  }

  // ── Participant joined → route to the lobby (effect above) ───────────────
  if (participant.isSuccess) {
    return (
      <View style={styles.container}>
        <Text style={styles.status} accessibilityRole="text">
          {t('join.welcome', { name: participant.data.guest.displayName })}
        </Text>
      </View>
    );
  }

  // ── Host exchanged → route to the lobby (host console reached separately) ─
  if (host.isSuccess) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('join.hostTitle')}
        </Text>
        <Text style={styles.status} accessibilityRole="text">
          {t('join.hostReady')}
        </Text>
      </View>
    );
  }

  if (resolved.isPending) {
    return (
      <View style={styles.container}>
        <Text style={styles.status} accessibilityRole="text">
          {t('join.resolving')}
        </Text>
      </View>
    );
  }

  if (resolved.isError || resolved.data === undefined) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('join.title')}
        </Text>
        <ApiErrorText error={resolved.error} />
      </View>
    );
  }

  const { role, joinState, startsAt } = resolved.data;
  const admittable = joinState === 'OPEN';

  // ── Host link ────────────────────────────────────────────────────────────
  if (role === 'HOST') {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('join.hostTitle')}
        </Text>
        <JoinStateNote
          joinState={joinState}
          localStart={formatDateTime(startsAt, i18n.language)}
        />
        <Text style={styles.body}>{t('join.hostIntro')}</Text>
        <ApiErrorText error={host.error} />
        <Pressable
          style={styles.button}
          accessibilityRole="button"
          accessibilityState={{ disabled: !admittable || host.isPending }}
          disabled={!admittable || host.isPending}
          onPress={() => host.mutate(token)}
        >
          <Text style={styles.buttonText}>{t('join.hostContinue')}</Text>
        </Pressable>
      </View>
    );
  }

  // ── Participant link → display-name-only join ────────────────────────────
  return (
    <View style={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('join.title')}
      </Text>
      <JoinStateNote
        joinState={joinState}
        localStart={formatDateTime(startsAt, i18n.language)}
      />
      {admittable ? (
        <>
          <Text style={styles.body}>{t('join.intro')}</Text>
          <Text style={styles.label}>{t('join.nameLabel')}</Text>
          <Controller
            control={control}
            name="displayName"
            render={({ field: { onChange, onBlur, value } }) => (
              <TextInput
                style={styles.input}
                accessibilityLabel={t('join.nameLabel')}
                autoCapitalize="words"
                autoCorrect={false}
                value={value}
                onBlur={onBlur}
                onChangeText={onChange}
              />
            )}
          />
          <FieldErrorText message={errors.displayName?.message} />
          <ApiErrorText error={participant.error} />
          <Pressable
            style={styles.button}
            accessibilityRole="button"
            accessibilityState={{ disabled: participant.isPending }}
            disabled={participant.isPending}
            onPress={handleSubmit((values) =>
              participant.mutate({ token, displayName: values.displayName }),
            )}
          >
            <Text style={styles.buttonText}>{t('join.submit')}</Text>
          </Pressable>
        </>
      ) : null}
    </View>
  );
}

/** Announces the resolved join state in the viewer's local time. */
function JoinStateNote({
  joinState,
  localStart,
}: {
  joinState: 'OPEN' | 'NOT_YET_STARTED' | 'ENDED' | 'CANCELLED';
  localStart: string;
}) {
  const { t } = useTranslation();
  if (joinState === 'ENDED') {
    return (
      <Text style={styles.alert} accessibilityRole="alert">
        {t('join.state.ended')}
      </Text>
    );
  }
  if (joinState === 'CANCELLED') {
    return (
      <Text style={styles.alert} accessibilityRole="alert">
        {t('join.state.cancelled')}
      </Text>
    );
  }
  if (joinState === 'NOT_YET_STARTED') {
    return (
      <Text style={styles.status} accessibilityRole="text">
        {t('join.state.notYetStarted', { time: localStart })}
      </Text>
    );
  }
  return (
    <Text style={styles.status} accessibilityRole="text">
      {t('join.state.open')}
    </Text>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 24,
    gap: 8,
  },
  title: {
    fontSize: 22,
    fontWeight: '600',
  },
  body: {
    fontSize: 15,
  },
  label: {
    fontSize: 13,
    fontWeight: '500',
    marginTop: 8,
    color: '#444',
  },
  status: {
    fontSize: 15,
  },
  alert: {
    fontSize: 15,
    color: '#b00020',
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
  },
  button: {
    marginTop: 16,
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 14,
    alignItems: 'center',
  },
  buttonText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '600',
  },
});
