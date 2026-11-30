{{- define "lite.sync" -}}
syncPolicy:
  automated:
    prune: true
    selfHeal: true
  syncOptions:
    - CreateNamespace=true
    - ServerSideApply=true
  retry:
    limit: 20
    backoff: { duration: 15s, factor: 2, maxDuration: 5m }
{{- end }}

{{- define "lite.ingressAnnotations" -}}
{{- if .Values.tls.enabled }}
cert-manager.io/cluster-issuer: letsencrypt
{{- end }}
{{- end }}
