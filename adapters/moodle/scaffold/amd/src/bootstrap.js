// This file is part of Scaffold - https://scaffold.ac/
//
// Scaffold is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// Scaffold is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with Moodle.  If not, see <https://www.gnu.org/licenses/>.

/**
 * Moodle AMD bootstrap for the Vite-built Scaffold bundle.
 *
 * @module     mod_scaffold/bootstrap
 * @copyright  2026 Rizvan Ali
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
import Ajax from "core/ajax";

const pendingMounts = new WeakMap();

const loadBundle = (config) =>
    new Promise((resolve, reject) => {
        if (window.ScaffoldMoodle) {
            resolve(window.ScaffoldMoodle);
            return;
        }

        const script = document.createElement("script");
        script.type = "module";
        script.src = config.bundleUrl;
        script.addEventListener(
            "load",
            () => {
                if (!window.ScaffoldMoodle) {
                    reject(new Error("Scaffold bundle did not register its mount API"));
                    return;
                }
                resolve(window.ScaffoldMoodle);
            },
            {once: true},
        );
        script.addEventListener(
            "error",
            () => reject(new Error("Scaffold bundle failed to load")),
            {
                once: true,
            },
        );
        document.head.append(script);
    });

export const init = (rootId, config) => {
    const root = document.getElementById(rootId);
    if (!root) {
        window.console.error(`Scaffold root element not found: ${rootId}`);
        return;
    }

    const generation = {};
    pendingMounts.set(root, generation);
    const isCurrent = () => root.isConnected && pendingMounts.get(root) === generation;
    const callMoodle = (methodname, args) => Ajax.call([{methodname, args}])[0];

    loadBundle(config)
        .then((bundle) => {
            if (isCurrent()) {
                bundle.mountMoodle(root, config, callMoodle);
            }
            return undefined;
        })
        .catch((error) => {
            if (!isCurrent()) {
                return;
            }
            window.console.error("Scaffold bundle failed to load", error);
            root.replaceChildren();
            const alert = document.createElement("div");
            alert.className = "sc-moodle-frame-error";
            alert.setAttribute("role", "alert");
            alert.textContent = config.loadError;
            root.append(alert);
        });
};
