import { SetMetadata } from '@nestjs/common';

export const AUDIT_ACTION = 'lumen:audit-action';

/** Mark a mutating handler for the append-only audit trail (Art. II/XX). e.g. `@Audit('course.published')`. */
export const Audit = (action: string): MethodDecorator => SetMetadata(AUDIT_ACTION, action);
