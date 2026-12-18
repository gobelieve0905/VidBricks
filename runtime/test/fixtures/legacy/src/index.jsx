import {registerRoot} from 'legacy-engine';
import {createVideo} from './Stage';
import * as art from './art';

registerRoot(createVideo(art.default, art.options));
