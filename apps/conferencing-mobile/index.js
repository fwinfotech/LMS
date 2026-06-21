/**
 * RN entry point. `AppRegistry.registerComponent` boots the JS app under the
 * native host; the name must match `app.json` `name` and the native projects'
 * `getMainComponentName()`. The app shell lives in src/app.tsx.
 */
import { AppRegistry } from 'react-native';
import { App } from './src/app';
import { name as appName } from './app.json';

AppRegistry.registerComponent(appName, () => App);
