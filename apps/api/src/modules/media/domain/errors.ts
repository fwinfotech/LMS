import { ForbiddenError, InvalidStateTransitionError, NotFoundError } from '@repo/shared-kernel';

export class MediaNotFoundError extends NotFoundError {
  constructor() {
    super('Media asset not found');
  }
}

export class MediaNotOwnerError extends ForbiddenError {
  constructor() {
    super('You are not allowed to access this media asset');
  }
}

/** Delivery requested for an asset that is not available (still scanning, quarantined, or deleted). */
export class MediaNotDeliverableError extends InvalidStateTransitionError {
  constructor() {
    super('Media asset is not available for delivery');
  }
}
