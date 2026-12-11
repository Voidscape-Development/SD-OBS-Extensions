/*
 * OBS Extensions - companion plugin for the OBS Extensions Stream Deck plugin
 * Copyright (C) 2026 Voidscape Media
 *
 * SPDX-License-Identifier: GPL-2.0-only
 */

/*
 * Installs the Stream Deck plugin from OBS. Release builds bundle the packaged
 * .streamDeckPlugin in the module's data directory; opening it hands it to the
 * Stream Deck app, which installs or updates it. A Tools menu item does that on
 * demand, and once OBS has loaded, the user is offered it when Stream Deck is
 * present without the plugin. Declining is remembered, the menu item stays.
 */

#include <obs-module.h>
#include <obs-frontend-api.h>
#include <util/config-file.h>
#include <util/platform.h>

#include "plugin-support.h"
#include "streamdeck-installer.h"

#ifdef _WIN32
#include <windows.h>
#include <shellapi.h>
#define STREAMDECK_DIR "Elgato/StreamDeck"
#else
#include <CoreFoundation/CoreFoundation.h>
#include <spawn.h>
#include <sys/wait.h>
extern char **environ;
#define STREAMDECK_DIR "com.elgato.StreamDeck"
#endif

#define SD_PLUGIN_UUID "dev.voidscape.obs-extensions"
#define CONFIG_SECTION "OBSExtensions"
#define CONFIG_DECLINED "DeclinedStreamDeckInstall"

static bool config_dir_exists(const char *name)
{
	char *path = os_get_config_path_ptr(name);
	bool exists = path && os_file_exists(path);
	bfree(path);
	return exists;
}

static bool ask(const char *title, const char *text)
{
#ifdef _WIN32
	wchar_t *wtitle = NULL, *wtext = NULL;
	os_utf8_to_wcs_ptr(title, 0, &wtitle);
	os_utf8_to_wcs_ptr(text, 0, &wtext);
	int answer = MessageBoxW(obs_frontend_get_main_window_handle(), wtext, wtitle, MB_YESNO | MB_ICONQUESTION);
	bfree(wtitle);
	bfree(wtext);
	return answer == IDYES;
#else
	CFStringRef cftitle = CFStringCreateWithCString(NULL, title, kCFStringEncodingUTF8);
	CFStringRef cftext = CFStringCreateWithCString(NULL, text, kCFStringEncodingUTF8);
	CFStringRef yes = CFStringCreateWithCString(NULL, obs_module_text("StreamDeck.Install"), kCFStringEncodingUTF8);
	CFStringRef no = CFStringCreateWithCString(NULL, obs_module_text("StreamDeck.Decline"), kCFStringEncodingUTF8);
	CFOptionFlags answer = kCFUserNotificationAlternateResponse;
	CFUserNotificationDisplayAlert(0, kCFUserNotificationNoteAlertLevel, NULL, NULL, NULL, cftitle, cftext, yes, no,
				       NULL, &answer);
	CFRelease(cftitle);
	CFRelease(cftext);
	CFRelease(yes);
	CFRelease(no);
	return answer == kCFUserNotificationDefaultResponse;
#endif
}

static void install(void *unused)
{
	UNUSED_PARAMETER(unused);
	/* The module path may be relative to OBS's working directory, which Stream
	 * Deck does not share, so hand it an absolute path. */
	char *rel = obs_module_file(SD_PLUGIN_UUID ".streamDeckPlugin");
	char *bundle = rel ? os_get_abs_path_ptr(rel) : NULL;
	bfree(rel);
	if (!bundle)
		return;
	obs_log(LOG_INFO, "Opening %s to install the Stream Deck plugin", bundle);
#ifdef _WIN32
	for (char *c = bundle; *c; c++)
		if (*c == '/')
			*c = '\\';
	wchar_t *wbundle = NULL;
	os_utf8_to_wcs_ptr(bundle, 0, &wbundle);
	INT_PTR result = (INT_PTR)ShellExecuteW(NULL, L"open", wbundle, NULL, NULL, SW_SHOWNORMAL);
	if (result <= 32)
		obs_log(LOG_WARNING, "Could not open the Stream Deck plugin (error %d)", (int)result);
	bfree(wbundle);
#else
	pid_t pid;
	int status = -1;
	char *argv[] = {"open", bundle, NULL};
	if (posix_spawnp(&pid, "open", NULL, NULL, argv, environ) == 0)
		waitpid(pid, &status, 0);
	if (status != 0)
		obs_log(LOG_WARNING, "Could not open the Stream Deck plugin (status %d)", status);
#endif
	bfree(bundle);
}

static void on_event(enum obs_frontend_event event, void *unused)
{
	UNUSED_PARAMETER(unused);
	if (event != OBS_FRONTEND_EVENT_FINISHED_LOADING)
		return;
	obs_frontend_remove_event_callback(on_event, NULL);

	config_t *config = obs_frontend_get_user_config();
	if (config_get_bool(config, CONFIG_SECTION, CONFIG_DECLINED) || !config_dir_exists(STREAMDECK_DIR) ||
	    config_dir_exists(STREAMDECK_DIR "/Plugins/" SD_PLUGIN_UUID ".sdPlugin"))
		return;

	if (ask(obs_module_text("StreamDeck.PromptTitle"), obs_module_text("StreamDeck.PromptText")))
		install(NULL);
	else
		config_set_bool(config, CONFIG_SECTION, CONFIG_DECLINED, true);
}

void obsx_streamdeck_installer_init(void)
{
	char *bundle = obs_module_file(SD_PLUGIN_UUID ".streamDeckPlugin");
	if (!bundle)
		return; /* Development build without a bundled plugin. */
	bfree(bundle);
	obs_frontend_add_tools_menu_item(obs_module_text("StreamDeck.MenuItem"), install, NULL);
	obs_frontend_add_event_callback(on_event, NULL);
}

void obsx_streamdeck_installer_free(void)
{
	obs_frontend_remove_event_callback(on_event, NULL);
}
