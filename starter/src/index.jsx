import {registerRoot} from 'remotion';
import {createVideo} from './Stage';
import * as art from './art';

registerRoot(createVideo(art.default, art.options));
