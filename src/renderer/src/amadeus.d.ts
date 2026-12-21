import type { AmadeusApi } from '../../shared/amadeus';

declare global {
  interface Window {
    amadeus: AmadeusApi;
  }
}
