import { app, Menu, type MenuItemConstructorOptions } from "electron";
import { desktopText as t } from "./locale";

const isMac = process.platform === "darwin";

export type MenuCommand =
  | { type: "show-search" }
  | { type: "show-workspace" }
  | { type: "open-folder" }
  | { type: "hide-window" };

let dispatch: (command: MenuCommand) => void = () => {};

function send(command: MenuCommand): void {
  dispatch(command);
}

function fileMenu(): MenuItemConstructorOptions {
  return {
    label: t("file"),
    submenu: [
      {
        label: t("showSearch"),
        accelerator: "CommandOrControl+Shift+Space",
        click: () => send({ type: "show-search" }),
      },
      {
        label: t("openWorkspace"),
        accelerator: "CommandOrControl+Shift+O",
        click: () => send({ type: "show-workspace" }),
      },
      {
        label: t("openFolder"),
        accelerator: "CmdOrCtrl+O",
        click: () => send({ type: "open-folder" }),
      },
      { type: "separator" },
      isMac
        ? { role: "close", label: t("close") }
        : { role: "quit", label: t("quit") },
    ],
  };
}

function template(): MenuItemConstructorOptions[] {
  return [
    ...(isMac
      ? ([
          {
            label: app.name,
            submenu: [
              { role: "about", label: t("about") },
              { type: "separator" },
              { role: "services", label: t("services") },
              { type: "separator" },
              { role: "hide", label: t("hide") },
              { role: "hideOthers", label: t("hideOthers") },
              { role: "unhide", label: t("unhide") },
              { type: "separator" },
              { role: "quit", label: t("quit") },
            ],
          },
        ] satisfies MenuItemConstructorOptions[])
      : []),
    fileMenu(),
    {
      label: t("edit"),
      submenu: [
        { role: "undo", label: t("undo") },
        { role: "redo", label: t("redo") },
        { type: "separator" },
        { role: "cut", label: t("cut") },
        { role: "copy", label: t("copy") },
        { role: "paste", label: t("paste") },
        ...(isMac
          ? ([
              { role: "pasteAndMatchStyle", label: t("pasteMatch") },
              { role: "delete", label: t("delete") },
              { role: "selectAll", label: t("selectAll") },
            ] satisfies MenuItemConstructorOptions[])
          : ([
              { role: "delete", label: t("delete") },
              { type: "separator" },
              { role: "selectAll", label: t("selectAll") },
            ] satisfies MenuItemConstructorOptions[])),
      ],
    },
    {
      label: t("view"),
      submenu: [
        { role: "reload", label: t("reload") },
        { role: "forceReload", label: t("forceReload") },
        { role: "toggleDevTools", label: t("devTools") },
        { type: "separator" },
        { role: "resetZoom", label: t("resetZoom") },
        { role: "zoomIn", label: t("zoomIn") },
        { role: "zoomOut", label: t("zoomOut") },
        { type: "separator" },
        { role: "togglefullscreen", label: t("fullscreen") },
      ],
    },
    {
      label: t("window"),
      submenu: [
        { role: "minimize", label: t("minimize") },
        { role: "zoom", label: t("zoom") },
        ...(isMac
          ? ([
              { type: "separator" },
              { role: "front", label: t("front") },
              { type: "separator" },
              { role: "window", label: t("window") },
            ] satisfies MenuItemConstructorOptions[])
          : ([{ role: "close", label: t("close") }] satisfies MenuItemConstructorOptions[])),
      ],
    },
  ];
}

export function buildAppMenu(
  commandDispatcher?: (command: MenuCommand) => void
): void {
  if (commandDispatcher) dispatch = commandDispatcher;
  Menu.setApplicationMenu(Menu.buildFromTemplate(template()));
}
