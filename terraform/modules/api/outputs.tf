output "id" {
  value = aws_apigatewayv2_api.public.id
}

output "execution_arn" {
  value = aws_apigatewayv2_api.public.execution_arn
}

# Base URL; each module adds its own paths
output "url" {
  value = aws_apigatewayv2_api.public.api_endpoint
}

# Once this is known, the routes are live
output "stage_id" {
  value = aws_apigatewayv2_stage.public.id
}
