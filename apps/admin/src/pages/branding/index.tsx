import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import {
  deriveAppliedTheme,
  roleHasPermission,
  starterThemeFor,
  z,
  type StarterThemeKey,
  type ThemeTokens,
} from '@repo/shared';
import {
  useBranding,
  useUpdateBranding,
  useUploadLogo,
  type UpdateBrandingDto,
} from '../../hooks/use-branding';
import { ApiErrorAlert, FieldError } from '../../components/api-error-alert';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';

/**
 * T041 — the branding editor (feature 017, US3). Fills feature 014's branding seam-stub
 * with the real editor (logo upload, palette picker, starter theme, room-name pattern,
 * email branding, join-page config, entitlement-gated white-label) + a LIVE preview that
 * runs the shared `deriveAppliedTheme` client-side (the SAME engine the server uses — no
 * drift) so the configurer sees the applied, AA-clamped colors and any contrast adjustment
 * before saving. The console shell/nav/route from 014 are unchanged. WCAG 2.2 AA:
 * labelled inputs, role="alert"/role="status" live regions, keyboard-operable controls.
 * Authorization is always server-side (foreign org → 404; non-Owner/Admin → 403; no MFA
 * → 403; unsafe palette → 422; not entitled → 403) — the UI only gates affordances.
 */

const HEX_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const hex = z.string().regex(HEX_RE, { message: 'branding_hex_invalid' });

const STARTER_KEYS: StarterThemeKey[] = [
  'NONE',
  'CLINIC',
  'FIRM',
  'SCHOOL',
  'STUDIO',
];

const editorSchema = z.object({
  primary: hex,
  accent: hex,
  surface: hex,
  starterTheme: z.enum(['NONE', 'CLINIC', 'FIRM', 'SCHOOL', 'STUDIO']),
  roomNamePattern: z.string().max(200),
  brandName: z.string().max(120),
  footerText: z.string().max(280),
  logoPlacement: z.enum(['left', 'center']),
  useThemeColors: z.boolean(),
  headline: z.string().max(160),
  subtext: z.string().max(280),
  showLogo: z.boolean(),
  whiteLabel: z.boolean(),
});

type EditorValues = z.infer<typeof editorSchema>;

export function BrandingPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const orgId = org?.orgId ?? '';
  const branding = useBranding(orgId, { enabled: org !== null });
  const save = useUpdateBranding(orgId);
  const uploadLogo = useUploadLogo(orgId);
  const [logo, setLogo] = useState<{ assetId: string; url: string } | null>(
    null,
  );

  const settings = branding.data;
  const canManage =
    org !== null && roleHasPermission(org.role, 'branding:manage');

  const defaults: EditorValues = useMemo(
    () => ({
      primary: settings?.palette.primary ?? '#1f5fbf',
      accent: settings?.palette.accent ?? settings?.palette.primary ?? '#1f5fbf',
      surface: settings?.palette.surface ?? '#ffffff',
      starterTheme: settings?.starterTheme ?? 'NONE',
      roomNamePattern: settings?.roomNamePattern ?? '',
      brandName: settings?.emailBranding.brandName ?? '',
      footerText: settings?.emailBranding.footerText ?? '',
      logoPlacement: settings?.emailBranding.logoPlacement ?? 'left',
      useThemeColors: settings?.emailBranding.useThemeColors ?? false,
      headline: settings?.joinPageConfig.headline ?? '',
      subtext: settings?.joinPageConfig.subtext ?? '',
      showLogo: settings?.joinPageConfig.showLogo ?? true,
      whiteLabel: settings?.whiteLabel ?? false,
    }),
    [settings],
  );

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<EditorValues>({
    resolver: zodResolver(editorSchema),
    values: defaults,
  });

  // Sync the stored logo into local state when the settings load.
  useEffect(() => {
    if (settings?.logo != null) {
      setLogo({ assetId: settings.logo.assetId, url: settings.logo.url });
    }
  }, [settings?.logo]);

  const watched = watch();

  // Live preview — the SAME pure engine the server uses (no drift). Reports the
  // AA-clamped applied tokens + any adjustments + whether the palette is unrecoverable.
  const applied = useMemo(
    () =>
      deriveAppliedTheme(
        {
          primary: watched.primary,
          accent: watched.accent,
          surface: watched.surface,
        },
        watched.starterTheme,
      ),
    [watched.primary, watched.accent, watched.surface, watched.starterTheme],
  );

  function adoptStarter(key: StarterThemeKey): void {
    setValue('starterTheme', key);
    const starter = starterThemeFor(key);
    if (starter !== null) {
      setValue('primary', starter.palette.primary);
      setValue('accent', starter.palette.accent ?? starter.palette.primary);
      setValue('surface', starter.palette.surface ?? '#ffffff');
      setValue('headline', starter.layout.headline);
      setValue('logoPlacement', starter.layout.logoPlacement);
      setValue('showLogo', starter.layout.showLogo);
    }
  }

  async function onLogoChange(file: File): Promise<void> {
    const buffer = await file.arrayBuffer();
    const bytes = toBase64(new Uint8Array(buffer));
    uploadLogo.mutate(
      { bytes, contentType: file.type },
      {
        onSuccess: (result) =>
          setLogo({ assetId: result.assetId, url: result.url }),
      },
    );
  }

  function onSubmit(values: EditorValues): void {
    const body: UpdateBrandingDto = {
      logoAssetId: logo?.assetId ?? null,
      palette: {
        primary: values.primary,
        accent: values.accent,
        surface: values.surface,
      },
      roomNamePattern:
        values.roomNamePattern === '' ? null : values.roomNamePattern,
      emailBranding: {
        brandName: values.brandName,
        footerText: values.footerText,
        logoPlacement: values.logoPlacement,
        useThemeColors: values.useThemeColors,
      },
      joinPageConfig: {
        headline: values.headline,
        subtext: values.subtext,
        showLogo: values.showLogo,
      },
      starterTheme: values.starterTheme,
      whiteLabel: values.whiteLabel,
    };
    save.mutate(body);
  }

  if (org === null) return <SignInGate />;

  return (
    <main>
      <AdminNav />
      <h1>{t('branding.title')}</h1>
      <p>{t('branding.intro')}</p>

      {branding.isPending ? <p>{t('branding.loading')}</p> : null}
      <ApiErrorAlert error={branding.error} />

      {settings !== undefined ? (
        <>
          <p data-testid="branding-source">
            {t('branding.source.label')}: {t(`branding.source.${settings.source}`)}
          </p>

          {!canManage ? <p role="status">{t('branding.readOnly')}</p> : null}
          {save.isSuccess ? (
            <p role="status">{t('branding.saved')}</p>
          ) : null}

          <form
            noValidate
            onSubmit={handleSubmit(onSubmit)}
            aria-disabled={!canManage}
          >
            {/* Logo */}
            <section aria-label={t('branding.logo.title')}>
              <h2>{t('branding.logo.title')}</h2>
              {logo !== null ? (
                <img
                  src={logo.url}
                  alt={t('branding.logo.current')}
                  data-testid="branding-logo"
                  width={120}
                />
              ) : (
                <p>{t('branding.logo.none')}</p>
              )}
              {canManage ? (
                <div>
                  <label htmlFor="branding-logo-input">
                    {t('branding.logo.upload')}
                  </label>
                  <input
                    id="branding-logo-input"
                    type="file"
                    accept="image/png,image/jpeg,image/svg+xml"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file !== undefined) void onLogoChange(file);
                    }}
                  />
                  <p id="branding-logo-hint">{t('branding.logo.hint')}</p>
                  {uploadLogo.isPending ? (
                    <p role="status">{t('branding.logo.uploading')}</p>
                  ) : null}
                  <ApiErrorAlert error={uploadLogo.error} />
                  {logo !== null ? (
                    <button type="button" onClick={() => setLogo(null)}>
                      {t('branding.logo.remove')}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </section>

            {/* Starter theme */}
            <section aria-label={t('branding.starter.title')}>
              <h2>{t('branding.starter.title')}</h2>
              <p>{t('branding.starter.hint')}</p>
              <label htmlFor="branding-starter">
                {t('branding.starter.title')}
              </label>
              <select
                id="branding-starter"
                value={watched.starterTheme}
                disabled={!canManage}
                onChange={(e) =>
                  adoptStarter(e.target.value as StarterThemeKey)
                }
              >
                {STARTER_KEYS.map((key) => (
                  <option key={key} value={key}>
                    {t(`branding.starter.${key}`)}
                  </option>
                ))}
              </select>
            </section>

            {/* Palette */}
            <section aria-label={t('branding.palette.title')}>
              <h2>{t('branding.palette.title')}</h2>
              <PaletteField
                id="branding-primary"
                label={t('branding.palette.primary')}
                disabled={!canManage}
                register={register('primary')}
                error={errors.primary?.message}
              />
              <PaletteField
                id="branding-accent"
                label={t('branding.palette.accent')}
                disabled={!canManage}
                register={register('accent')}
                error={errors.accent?.message}
              />
              <PaletteField
                id="branding-surface"
                label={t('branding.palette.surface')}
                disabled={!canManage}
                register={register('surface')}
                error={errors.surface?.message}
              />
            </section>

            {/* Room name pattern */}
            <section aria-label={t('branding.roomName.title')}>
              <h2>{t('branding.roomName.title')}</h2>
              <label htmlFor="branding-room-pattern">
                {t('branding.roomName.label')}
              </label>
              <input
                id="branding-room-pattern"
                type="text"
                disabled={!canManage}
                aria-describedby="branding-room-pattern-hint"
                {...register('roomNamePattern')}
              />
              <p id="branding-room-pattern-hint">
                {t('branding.roomName.hint')}
              </p>
            </section>

            {/* Email branding */}
            <section aria-label={t('branding.email.title')}>
              <h2>{t('branding.email.title')}</h2>
              <label htmlFor="branding-brand-name">
                {t('branding.email.brandName')}
              </label>
              <input
                id="branding-brand-name"
                type="text"
                disabled={!canManage}
                {...register('brandName')}
              />
              <label htmlFor="branding-footer">
                {t('branding.email.footerText')}
              </label>
              <input
                id="branding-footer"
                type="text"
                disabled={!canManage}
                {...register('footerText')}
              />
              <label htmlFor="branding-logo-placement">
                {t('branding.email.logoPlacement')}
              </label>
              <select
                id="branding-logo-placement"
                disabled={!canManage}
                {...register('logoPlacement')}
              >
                <option value="left">
                  {t('branding.email.placementLeft')}
                </option>
                <option value="center">
                  {t('branding.email.placementCenter')}
                </option>
              </select>
              <label>
                <input
                  type="checkbox"
                  disabled={!canManage}
                  {...register('useThemeColors')}
                />
                {t('branding.email.useThemeColors')}
              </label>
            </section>

            {/* Join page */}
            <section aria-label={t('branding.joinPage.title')}>
              <h2>{t('branding.joinPage.title')}</h2>
              <label htmlFor="branding-headline">
                {t('branding.joinPage.headline')}
              </label>
              <input
                id="branding-headline"
                type="text"
                disabled={!canManage}
                {...register('headline')}
              />
              <label htmlFor="branding-subtext">
                {t('branding.joinPage.subtext')}
              </label>
              <input
                id="branding-subtext"
                type="text"
                disabled={!canManage}
                {...register('subtext')}
              />
              <label>
                <input
                  type="checkbox"
                  disabled={!canManage}
                  {...register('showLogo')}
                />
                {t('branding.joinPage.showLogo')}
              </label>
            </section>

            {/* White-label (entitlement-gated server-side) */}
            <section aria-label={t('branding.whiteLabel.title')}>
              <h2>{t('branding.whiteLabel.title')}</h2>
              <label>
                <input
                  type="checkbox"
                  disabled={!canManage}
                  {...register('whiteLabel')}
                />
                {t('branding.whiteLabel.label')}
              </label>
              <p>{t('branding.whiteLabel.hint')}</p>
              {settings.whiteLabel && !settings.effectiveWhiteLabel ? (
                <p role="status">{t('branding.whiteLabel.effectiveOff')}</p>
              ) : null}
            </section>

            <ApiErrorAlert error={save.error} />
            {canManage ? (
              <button type="submit" disabled={save.isPending || !applied.safe}>
                {t('branding.save')}
              </button>
            ) : null}
          </form>

          {/* Live preview — the applied (AA-clamped) theme + adjustment notices. */}
          <BrandingPreview
            tokens={applied.tokens}
            safe={applied.safe}
            unsafeToken={applied.unsafeToken ?? null}
            adjustments={applied.adjustments}
            logoUrl={logo?.url ?? null}
            headline={watched.headline}
          />
        </>
      ) : null}
    </main>
  );
}

/** Base64-encode bytes in chunks (a single `String.fromCharCode(...all)` spread can
 * overflow the call stack for a multi-MiB logo). */
function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** A hex text input paired with a native color swatch (kept in sync). */
function PaletteField({
  id,
  label,
  disabled,
  register,
  error,
}: {
  id: string;
  label: string;
  disabled: boolean;
  register: ReturnType<ReturnType<typeof useForm<EditorValues>>['register']>;
  error: string | undefined;
}) {
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        inputMode="text"
        autoComplete="off"
        disabled={disabled}
        aria-invalid={error !== undefined}
        aria-describedby={`${id}-error`}
        {...register}
      />
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}

/** The live, AA-aware preview surface (FR-013/FR-006). */
function BrandingPreview({
  tokens,
  safe,
  unsafeToken,
  adjustments,
  logoUrl,
  headline,
}: {
  tokens: ThemeTokens;
  safe: boolean;
  unsafeToken: string | null;
  adjustments: readonly {
    token: string;
    from: string;
    to: string;
    ratioBefore: number;
    ratioAfter: number;
  }[];
  logoUrl: string | null;
  headline: string;
}) {
  const { t } = useTranslation();
  return (
    <section aria-label={t('branding.preview.title')} data-testid="branding-preview">
      <h2>{t('branding.preview.title')}</h2>
      <div
        data-testid="branding-preview-surface"
        style={{
          backgroundColor: tokens.surface,
          color: tokens.onSurface,
          padding: '1rem',
          border: `2px solid ${tokens.focus}`,
        }}
      >
        {logoUrl !== null ? (
          <img src={logoUrl} alt="" width={80} />
        ) : null}
        <p style={{ color: tokens.onSurface }}>
          {headline === '' ? t('branding.preview.headingFallback') : headline}
        </p>
        <button
          type="button"
          style={{ backgroundColor: tokens.primary, color: tokens.onPrimary }}
        >
          {t('branding.preview.sampleButton')}
        </button>{' '}
        <a href="#preview" style={{ color: tokens.primary }}>
          {t('branding.preview.sampleLink')}
        </a>
      </div>

      {safe ? (
        <p role="status" data-testid="branding-safe">
          {t('branding.preview.safe')}
        </p>
      ) : (
        <p role="alert" data-testid="branding-unsafe">
          {t('branding.preview.unsafe', { token: unsafeToken ?? '' })}
        </p>
      )}

      {adjustments.length > 0 ? (
        <div data-testid="branding-adjustments" role="status">
          <h3>{t('branding.adjustments.title')}</h3>
          <p>{t('branding.adjustments.intro')}</p>
          <ul>
            {adjustments.map((adj) => (
              <li key={adj.token}>
                {t('branding.adjustments.item', {
                  token: adj.token,
                  from: adj.from,
                  to: adj.to,
                  ratioBefore: adj.ratioBefore.toFixed(2),
                  ratioAfter: adj.ratioAfter.toFixed(2),
                })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
