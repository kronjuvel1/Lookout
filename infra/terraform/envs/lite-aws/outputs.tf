output "lookout_url" {
  description = "The live link (ready a few minutes after the server boots)."
  value       = "${var.tls == "none" ? "http" : "https"}://${local.domain}"
}

output "grafana_url" {
  description = "Public read-only Grafana."
  value       = "${var.tls == "none" ? "http" : "https"}://grafana.${local.domain}"
}

output "shell" {
  description = "Open a shell (no SSH needed), then: sudo tail -f /var/log/lookout-bootstrap.log"
  value       = "aws ssm start-session --region ${var.region} --target ${aws_instance.this.id}"
}
