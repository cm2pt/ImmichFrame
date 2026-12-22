using ImmichFrame.Core.Api;
using Microsoft.Extensions.DependencyInjection;

namespace ImmichFrame.Core.Helpers;

public static class ImmichApiHttpClientExtensions
{
    public const string ImmichApiAccountClient = "ImmichApiAccountClient";

    public static IHttpClientBuilder AddImmichApiHttpClient(this IServiceCollection services)
    {
        services.AddTransient<RedirectLoggingHandler>();

        return services.AddHttpClient(ImmichApiAccountClient)
            .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false })
            .AddHttpMessageHandler<RedirectLoggingHandler>();
    }

    /// <summary>An Immich client for one server and key, on the shared account HTTP client.</summary>
    public static ImmichApi CreateImmichApi(this IHttpClientFactory factory, string serverUrl, string apiKey)
    {
        var httpClient = factory.CreateClient(ImmichApiAccountClient);
        httpClient.UseApiKey(apiKey);
        return new ImmichApi(serverUrl, httpClient);
    }
}
