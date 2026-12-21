export const GET_VERSION_CHANNEL = 'amadeus:getVersion';

export interface AmadeusApi {
  getVersion(): Promise<string>;
}
