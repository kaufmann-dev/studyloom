import type { ProviderLimitInfo } from '#lib/domain.js';

declare global {
	namespace App {
		interface Error {
			message: string;
			/** Set when a provider's usage limit or credits refused the request. */
			limit?: ProviderLimitInfo;
		}
		interface Locals {
			session: { subject: string; name: string } | null;
		}
		interface PageData {
			session: { subject: string; name: string } | null;
		}
	}
}
export {};
