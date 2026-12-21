import {piTransport} from './agent-wire.mjs';
// Independent review deliberately has no writing or execution tools.
import {registerObservationTools} from './agent-observe.mjs';
import {requestObservation} from './observation-channel.mjs';
export default function register(pi){
  registerObservationTools(piTransport(pi),requestObservation);
}
