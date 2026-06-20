/** DI tokens for the 040 federation module (binds ports → adapters in the module, Art. XII). */
export const FEDERATION_REPOSITORY = Symbol('FEDERATION_REPOSITORY');
export const MFA_REPOSITORY = Symbol('MFA_REPOSITORY');
export const OIDC_PORT = Symbol('OIDC_PORT');
export const SAML_PORT = Symbol('SAML_PORT');
export const TOTP_PORT = Symbol('TOTP_PORT');
export const SECRET_BOX_PORT = Symbol('SECRET_BOX_PORT');
export const SOCIAL_PROVIDER_REGISTRY = Symbol('SOCIAL_PROVIDER_REGISTRY');
export const SIGN_IN_POLICY_READER = Symbol('SIGN_IN_POLICY_READER');
export const RECOVERY_CODE_HASHER = Symbol('RECOVERY_CODE_HASHER');
