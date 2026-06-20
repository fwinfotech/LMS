// 051 notifications server module barrel — the durable repository, the orchestrating service, the
// delivery worker, and the in_app/email transports behind the ChannelTransport port. The composition
// root (routes.ts / server.ts) wires these; the domain (producer/decide/channel/digest) lives in
// @novaflow/notifications.
export * from './email-transport';
export * from './email-transport.fake';
export * from './in-app-transport';
export * from './repository';
export * from './service';
export * from './worker';
