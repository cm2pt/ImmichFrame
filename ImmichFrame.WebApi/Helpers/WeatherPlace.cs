using System.Globalization;
using System.Text.Json;

namespace ImmichFrame.WebApi.Helpers
{
    public class WeatherPlaceRequestDto
    {
        public string? ApiKey { get; set; }

        /// <summary>"latitude,longitude", as in the WeatherLatLong setting.</summary>
        public string? LatLong { get; set; }

        public string? Language { get; set; }
    }

    public class WeatherPlaceDto
    {
        /// <summary>The place OpenWeatherMap reports for these coordinates (what the frame shows); null when unknown.</summary>
        public string? Name { get; set; }
        public string Message { get; set; } = string.Empty;
        /// <summary>The lookup failed (key refused, no answer): the page shows Message as a problem.</summary>
        public bool Failed { get; set; }
        /// <summary>
        /// OpenWeatherMap refused the key (HTTP 401). Only then does the page say the key wasn't
        /// accepted; any other failure (too many requests, an outage, no answer) leaves the key alone.
        /// </summary>
        public bool Refused { get; set; }
    }

    public class WeatherSearchRequestDto
    {
        public string? ApiKey { get; set; }

        /// <summary>A place as people type it: "Montreal", "Vienna, AT", "Springfield, IL, US".</summary>
        public string? Query { get; set; }

        public string? Language { get; set; }
    }

    public class WeatherPlaceOptionDto
    {
        public string Name { get; set; } = string.Empty;
        /// <summary>The state or region, when OpenWeatherMap has one.</summary>
        public string? Region { get; set; }
        /// <summary>The ISO country code ("PT").</summary>
        public string? Country { get; set; }
        /// <summary>"latitude,longitude", ready for the WeatherLatLong setting.</summary>
        public string LatLong { get; set; } = string.Empty;
    }

    public class WeatherSearchDto
    {
        public List<WeatherPlaceOptionDto> Places { get; set; } = new();
        public string Message { get; set; } = string.Empty;
        public bool Failed { get; set; }
    }

    /// <summary>
    /// Names the weather location the way the frame will, so the admin page can show "Montreal"
    /// rather than bare coordinates. Uses OpenWeatherMap's current weather for the point.
    /// </summary>
    public static class WeatherPlace
    {
        /// <summary>Reads "lat,long" with a dot as the decimal separator, whatever the server's culture.</summary>
        public static bool TryParseLatLong(string? value, out double latitude, out double longitude)
        {
            latitude = longitude = 0;
            var parts = (value ?? string.Empty).Split(',', StringSplitOptions.TrimEntries);
            return parts.Length == 2
                && double.TryParse(parts[0], NumberStyles.Float, CultureInfo.InvariantCulture, out latitude)
                && double.TryParse(parts[1], NumberStyles.Float, CultureInfo.InvariantCulture, out longitude)
                && latitude is >= -90 and <= 90
                && longitude is >= -180 and <= 180;
        }

        public static async Task<WeatherPlaceDto> Lookup(WeatherPlaceRequestDto request)
        {
            if (string.IsNullOrWhiteSpace(request.ApiKey))
            {
                return new WeatherPlaceDto { Message = "No OpenWeatherMap API key." };
            }

            if (!TryParseLatLong(request.LatLong, out var latitude, out var longitude))
            {
                return new WeatherPlaceDto { Message = "Enter latitude and longitude, like 45.51, −73.57." };
            }

            try
            {
                var service = new OpenWeatherMap.OpenWeatherMapService(new OpenWeatherMap.OpenWeatherMapOptions
                {
                    ApiKey = request.ApiKey,
                    Language = ImmichFrame.Core.Helpers.LanguageCodes.ForOpenWeatherMap(request.Language)
                });
                var weather = await service.GetCurrentWeatherAsync(latitude, longitude);
                return string.IsNullOrWhiteSpace(weather?.CityName)
                    ? new WeatherPlaceDto { Message = "OpenWeatherMap has no place name here." }
                    : new WeatherPlaceDto { Name = weather.CityName };
            }
            catch (Exception ex)
            {
                return new WeatherPlaceDto { Message = Describe(ex), Failed = true, Refused = IsRefused(ex) };
            }
        }

        /// <summary>
        /// The named client for OpenWeatherMap's geocoding, registered in Program.cs with a
        /// 10-second timeout; tests give it their own handler.
        /// </summary>
        public const string HttpClientName = "OpenWeatherMapGeocoding";

        /// <summary>The time a place search may take before the page says it didn't answer.</summary>
        public static readonly TimeSpan Timeout = TimeSpan.FromSeconds(10);

        /// <summary>
        /// Places matching a name, from OpenWeatherMap's geocoding, so the location can be chosen
        /// by name ("Montreal") instead of typed as coordinates. The key never leaves the server.
        /// </summary>
        public static async Task<WeatherSearchDto> Search(HttpClient http, WeatherSearchRequestDto request)
        {
            if (string.IsNullOrWhiteSpace(request.ApiKey))
            {
                return new WeatherSearchDto { Message = "No OpenWeatherMap API key." };
            }

            var query = request.Query?.Trim() ?? string.Empty;
            if (query.Length < 2)
            {
                return new WeatherSearchDto();
            }

            try
            {
                var url = "https://api.openweathermap.org/geo/1.0/direct?limit=5"
                    + $"&q={Uri.EscapeDataString(query)}&appid={Uri.EscapeDataString(request.ApiKey.Trim())}";
                using var response = await http.GetAsync(url);
                response.EnsureSuccessStatusCode();
                var json = await response.Content.ReadAsStringAsync();
                var language = ImmichFrame.Core.Helpers.LanguageCodes.ForOpenWeatherMap(request.Language);
                var places = ParsePlaces(json, language);
                return new WeatherSearchDto
                {
                    Places = places,
                    Message = places.Count == 0 ? $"No place called “{query}”." : string.Empty
                };
            }
            catch (Exception ex)
            {
                return new WeatherSearchDto { Message = Describe(ex), Failed = true };
            }
        }

        /// <summary>
        /// OpenWeatherMap's geocoding answer as choices: named in the frame's language when it has
        /// that name, coordinates with a dot whatever the server's culture, the same place once.
        /// </summary>
        internal static List<WeatherPlaceOptionDto> ParsePlaces(string json, string? language)
        {
            var places = new List<WeatherPlaceOptionDto>();
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Array)
            {
                return places;
            }

            var code = (language ?? string.Empty).Split('_', '-')[0].ToLowerInvariant();
            foreach (var item in doc.RootElement.EnumerateArray())
            {
                if (!item.TryGetProperty("lat", out var lat) || !item.TryGetProperty("lon", out var lon)
                    || lat.ValueKind != JsonValueKind.Number || lon.ValueKind != JsonValueKind.Number)
                {
                    continue;
                }

                var name = item.TryGetProperty("name", out var n) ? n.GetString() ?? string.Empty : string.Empty;
                if (code.Length > 0 && item.TryGetProperty("local_names", out var local)
                    && local.ValueKind == JsonValueKind.Object
                    && local.TryGetProperty(code, out var localName)
                    && !string.IsNullOrWhiteSpace(localName.GetString()))
                {
                    name = localName.GetString()!;
                }

                if (string.IsNullOrWhiteSpace(name))
                {
                    continue;
                }

                var option = new WeatherPlaceOptionDto
                {
                    Name = name,
                    Region = item.TryGetProperty("state", out var st) ? st.GetString() : null,
                    Country = item.TryGetProperty("country", out var co) ? co.GetString() : null,
                    LatLong = string.Create(CultureInfo.InvariantCulture,
                        $"{Math.Round(lat.GetDouble(), 4)},{Math.Round(lon.GetDouble(), 4)}")
                };
                if (!places.Any(p => p.Name == option.Name && p.Region == option.Region && p.Country == option.Country))
                {
                    places.Add(option);
                }
            }

            return places;
        }

        /// <summary>The key itself was refused: a 401 from OpenWeatherMap, and nothing else.</summary>
        internal static bool IsRefused(Exception ex) =>
            ex is HttpRequestException { StatusCode: System.Net.HttpStatusCode.Unauthorized };

        /// <summary>What went wrong, in the page's words (never .NET's exception text).</summary>
        internal static string Describe(Exception ex) => ex switch
        {
            HttpRequestException { StatusCode: System.Net.HttpStatusCode.Unauthorized } =>
                "OpenWeatherMap didn’t accept this API key. Check it, or wait: a new key can take a few hours to start working.",
            HttpRequestException { StatusCode: System.Net.HttpStatusCode.TooManyRequests } =>
                "OpenWeatherMap says this key has made too many requests. Try again later.",
            HttpRequestException { StatusCode: { } status } =>
                $"OpenWeatherMap answered with an error (HTTP {(int)status}). Try again later.",
            TaskCanceledException or TimeoutException =>
                "OpenWeatherMap didn’t answer in time. Try again later.",
            _ => "OpenWeatherMap can’t be reached. Check the server’s internet connection."
        };
    }
}
