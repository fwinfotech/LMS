/** DI tokens for the 052 content-standards module (SCORM / xAPI / LTI). */

// Repositories (one per model)
export const PACKAGE_REPOSITORY = Symbol('PACKAGE_REPOSITORY');
export const SESSION_REPOSITORY = Symbol('SESSION_REPOSITORY');
export const LEARNING_RECORD_REPOSITORY = Symbol('LEARNING_RECORD_REPOSITORY');
export const TOOL_REPOSITORY = Symbol('TOOL_REPOSITORY');
export const PLACEMENT_REPOSITORY = Symbol('PLACEMENT_REPOSITORY');
export const LAUNCH_REPOSITORY = Symbol('LAUNCH_REPOSITORY');
export const BINDING_REPOSITORY = Symbol('BINDING_REPOSITORY');
export const SCORE_REPOSITORY = Symbol('SCORE_REPOSITORY');

// Ports (infrastructure boundaries)
export const PACKAGE_STORAGE_PORT = Symbol('PACKAGE_STORAGE_PORT');
export const MANIFEST_PARSER_PORT = Symbol('MANIFEST_PARSER_PORT');
export const COMPLETION_WRITE_BACK_PORT = Symbol('COMPLETION_WRITE_BACK_PORT');
export const GRADE_WRITE_BACK_PORT = Symbol('GRADE_WRITE_BACK_PORT');
export const GRADEBOOK_ITEM_PORT = Symbol('GRADEBOOK_ITEM_PORT');
export const LTI_SIGNER_PORT = Symbol('LTI_SIGNER_PORT');
export const JWKS_VERIFIER_PORT = Symbol('JWKS_VERIFIER_PORT');
export const ENROLLMENT_CHECK_PORT = Symbol('ENROLLMENT_CHECK_PORT');
export const LESSON_BLOCK_PORT = Symbol('LESSON_BLOCK_PORT');
export const IMPORT_QUEUE_PORT = Symbol('IMPORT_QUEUE_PORT');
export const LRS_CREDENTIAL_PORT = Symbol('LRS_CREDENTIAL_PORT');
