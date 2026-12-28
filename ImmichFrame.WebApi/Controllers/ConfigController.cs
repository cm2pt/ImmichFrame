using System.Text.Json;
using ImmichFrame.WebApi.Helpers;
using ImmichFrame.Core.Interfaces;
using ImmichFrame.WebApi.Models;
using ImmichFrame.WebApi.Services;
using Microsoft.AspNetCore.Mvc;

namespace ImmichFrame.WebApi.Controllers
{
    [ApiController]
    [TrackScreen]
    [Route("api/[controller]")]
    public class ConfigController : ControllerBase
    {
        private readonly ILogger<AssetController> _logger;
        private readonly IClientSettings _settings;
        private readonly IServerSettings _serverSettings;

        public ConfigController(ILogger<AssetController> logger, IClientSettings settings, IServerSettings serverSettings)
        {
            _logger = logger;
            _settings = settings;
            _serverSettings = serverSettings;
        }

        [HttpGet(Name = "GetConfig")]
        public ClientSettingsDto GetConfig(string clientIdentifier = "")
        {
            var sanitizedClientIdentifier = clientIdentifier.SanitizeString();
            _logger.LogDebug("Config requested by '{sanitizedClientIdentifier}'", sanitizedClientIdentifier);
            return new ClientSettingsDto(_settings) { PhotosVersion = PhotosVersion() };
        }

        private string PhotosVersion()
        {
            var accounts = _serverSettings.Accounts.Select(account =>
            {
                var photos = JsonSerializer.SerializeToNode(account)!.AsObject();
                photos.Remove(nameof(IAccountSettings.ApiKey));
                photos.Remove(nameof(IAccountSettings.ApiKeyFile));
                return photos;
            });
            return SettingsService.Fingerprint(
                JsonSerializer.Serialize(new { _serverSettings.GeneralSettings.SlideshowOrder, accounts }));
        }

        [HttpGet("Version", Name = "GetVersion")]
        public string GetVersion()
        {
            return System.Reflection.Assembly.GetExecutingAssembly().GetName().Version?.ToString() ?? "unknown";
        }
    }
}