import { render } from "preact";
import { Shared } from "./Shared";
import "./share.css";

// The page a share link opens, for a reader without an account. Of the app it takes only what
// shows notes and numbers: no sign-in, no service worker, and nothing is kept on the device.
render(<Shared />, document.getElementById("share")!);
