
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "admin_audit_logs": {
                  Row: {
                    "action": string,"admin_user_id": string,"created_at": string,"detail": NonNullable<Json>,"id": string,"target_id": string | null,"target_type": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"admin_user_id": string,"created_at"?: string,"detail"?: NonNullable<Json>,"id"?: string,"target_id"?: string | null,"target_type"?: string | null
                  }
                  Update: {
                    "action"?: string,"admin_user_id"?: string,"created_at"?: string,"detail"?: NonNullable<Json>,"id"?: string,"target_id"?: string | null,"target_type"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"ai_rate_counters": {
                  Row: {
                    "blocked": number,"bucket": string,"count": number,"user_id": string,"window_start": string
                  }
                  ComputedFields: never
                  Insert: {
                    "blocked"?: number,"bucket": string,"count"?: number,"user_id": string,"window_start": string
                  }
                  Update: {
                    "blocked"?: number,"bucket"?: string,"count"?: number,"user_id"?: string,"window_start"?: string
                  }
                  Relationships: [
                    
                  ]
                },"ai_spend_monthly": {
                  Row: {
                    "call_count": number,"id": string,"month": string,"scope": string,"total_usd": number,"updated_at": string,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "call_count"?: number,"id"?: string,"month": string,"scope": string,"total_usd"?: number,"updated_at"?: string,"user_id"?: string | null
                  }
                  Update: {
                    "call_count"?: number,"id"?: string,"month"?: string,"scope"?: string,"total_usd"?: number,"updated_at"?: string,"user_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"ai_usage_alerts": {
                  Row: {
                    "created_at": string,"dedupe_key": string,"detail": NonNullable<Json>,"id": string,"kind": string,"resolution": string | null,"resolved_at": string | null,"resolved_by": string | null,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"dedupe_key": string,"detail"?: NonNullable<Json>,"id"?: string,"kind": string,"resolution"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"user_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"dedupe_key"?: string,"detail"?: NonNullable<Json>,"id"?: string,"kind"?: string,"resolution"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"user_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"ai_usage_records": {
                  Row: {
                    "cache_read_tokens": number,"cache_write_tokens": number,"cost_usd": number,"created_at": string,"id": string,"input_hash": string | null,"input_ratio": number | null,"input_tokens": number,"latency_ms": number | null,"model": string,"ok": boolean,"outcome": string | null,"output_tokens": number,"session_id": string | null,"task": string,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "cache_read_tokens"?: number,"cache_write_tokens"?: number,"cost_usd": number,"created_at"?: string,"id"?: string,"input_hash"?: string | null,"input_ratio"?: number | null,"input_tokens"?: number,"latency_ms"?: number | null,"model": string,"ok": boolean,"outcome"?: string | null,"output_tokens"?: number,"session_id"?: string | null,"task": string,"user_id"?: string | null
                  }
                  Update: {
                    "cache_read_tokens"?: number,"cache_write_tokens"?: number,"cost_usd"?: number,"created_at"?: string,"id"?: string,"input_hash"?: string | null,"input_ratio"?: number | null,"input_tokens"?: number,"latency_ms"?: number | null,"model"?: string,"ok"?: boolean,"outcome"?: string | null,"output_tokens"?: number,"session_id"?: string | null,"task"?: string,"user_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"analytics_identities": {
                  Row: {
                    "analytics_id": string,"created_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analytics_id"?: string,"created_at"?: string,"user_id": string
                  }
                  Update: {
                    "analytics_id"?: string,"created_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"ancestors": {
                  Row: {
                    "created_at": string,"domain": string,"embeddable": boolean,"fetch_status": string,"fetched_at": string,"id": string,"key": string,"kind": string,"site_name": string | null,"thumbnail_url": string | null,"title": string | null,"updated_at": string,"url": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"domain": string,"embeddable"?: boolean,"fetch_status": string,"fetched_at"?: string,"id"?: string,"key": string,"kind": string,"site_name"?: string | null,"thumbnail_url"?: string | null,"title"?: string | null,"updated_at"?: string,"url": string
                  }
                  Update: {
                    "created_at"?: string,"domain"?: string,"embeddable"?: boolean,"fetch_status"?: string,"fetched_at"?: string,"id"?: string,"key"?: string,"kind"?: string,"site_name"?: string | null,"thumbnail_url"?: string | null,"title"?: string | null,"updated_at"?: string,"url"?: string
                  }
                  Relationships: [
                    
                  ]
                },"app_config": {
                  Row: {
                    "ai_budget_alert_ratio": number,"ai_enabled": boolean,"ai_monthly_budget_usd": number,"ai_protection": NonNullable<Json>,"draft_expiry_not_before": string,"draft_retention_days": number,"errors_seen_at": string | null,"id": boolean,"invite_quota": number,"max_photos_per_cook": number,"max_users": number,"notification_merge_minutes": number,"perf_sample_rate": number,"reaction_push_delay_minutes": number,"registration_mode": string,"soft_delete_retention_days": number,"text_limits": NonNullable<Json>,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_budget_alert_ratio"?: number,"ai_enabled"?: boolean,"ai_monthly_budget_usd"?: number,"ai_protection"?: NonNullable<Json>,"draft_expiry_not_before"?: string,"draft_retention_days"?: number,"errors_seen_at"?: string | null,"id"?: boolean,"invite_quota"?: number,"max_photos_per_cook"?: number,"max_users"?: number,"notification_merge_minutes"?: number,"perf_sample_rate"?: number,"reaction_push_delay_minutes"?: number,"registration_mode"?: string,"soft_delete_retention_days"?: number,"text_limits"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Update: {
                    "ai_budget_alert_ratio"?: number,"ai_enabled"?: boolean,"ai_monthly_budget_usd"?: number,"ai_protection"?: NonNullable<Json>,"draft_expiry_not_before"?: string,"draft_retention_days"?: number,"errors_seen_at"?: string | null,"id"?: boolean,"invite_quota"?: number,"max_photos_per_cook"?: number,"max_users"?: number,"notification_merge_minutes"?: number,"perf_sample_rate"?: number,"reaction_push_delay_minutes"?: number,"registration_mode"?: string,"soft_delete_retention_days"?: number,"text_limits"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"background_jobs": {
                  Row: {
                    "attempts": number,"created_at": string,"dedupe_key": string,"id": string,"kind": string,"last_error": string | null,"locked_at": string | null,"max_attempts": number,"payload": NonNullable<Json>,"requested_by": string | null,"run_after": string,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"created_at"?: string,"dedupe_key": string,"id"?: string,"kind": string,"last_error"?: string | null,"locked_at"?: string | null,"max_attempts"?: number,"payload"?: NonNullable<Json>,"requested_by"?: string | null,"run_after"?: string,"status"?: string,"updated_at"?: string
                  }
                  Update: {
                    "attempts"?: number,"created_at"?: string,"dedupe_key"?: string,"id"?: string,"kind"?: string,"last_error"?: string | null,"locked_at"?: string | null,"max_attempts"?: number,"payload"?: NonNullable<Json>,"requested_by"?: string | null,"run_after"?: string,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"blocks": {
                  Row: {
                    "blocked_user_id": string,"created_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "blocked_user_id": string,"created_at"?: string,"user_id": string
                  }
                  Update: {
                    "blocked_user_id"?: string,"created_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"calendar_days": {
                  Row: {
                    "date": string,"day_off": boolean | null,"lunar_day": number,"lunar_leap": boolean,"lunar_month": number,"note": string | null,"solar_term": string | null,"solar_term_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "date": string,"day_off"?: boolean | null,"lunar_day": number,"lunar_leap": boolean,"lunar_month": number,"note"?: string | null,"solar_term"?: string | null,"solar_term_at"?: string | null
                  }
                  Update: {
                    "date"?: string,"day_off"?: boolean | null,"lunar_day"?: number,"lunar_leap"?: boolean,"lunar_month"?: number,"note"?: string | null,"solar_term"?: string | null,"solar_term_at"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"comment_reaction_notices": {
                  Row: {
                    "actor_id": string,"comment_id": string,"created_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id": string,"comment_id": string,"created_at"?: string
                  }
                  Update: {
                    "actor_id"?: string,"comment_id"?: string,"created_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "comment_reaction_notices_comment_id_fkey"
      columns: ["comment_id"]
isOneToOne: false
      referencedRelation: "comments"
      referencedColumns: ["id"]
    }
                  ]
                },"comment_reactions": {
                  Row: {
                    "comment_id": string,"created_at": string,"id": string,"kind": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "comment_id": string,"created_at"?: string,"id"?: string,"kind"?: string,"user_id": string
                  }
                  Update: {
                    "comment_id"?: string,"created_at"?: string,"id"?: string,"kind"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "comment_reactions_comment_id_fkey"
      columns: ["comment_id"]
isOneToOne: false
      referencedRelation: "comments"
      referencedColumns: ["id"]
    }
                  ]
                },"comments": {
                  Row: {
                    "created_at": string,"deleted_at": string | null,"deleted_by": string | null,"id": string,"parent_comment_id": string | null,"post_id": string,"text": string,"updated_at": string,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"deleted_at"?: string | null,"deleted_by"?: string | null,"id": string,"parent_comment_id"?: string | null,"post_id": string,"text": string,"updated_at"?: string,"user_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"deleted_at"?: string | null,"deleted_by"?: string | null,"id"?: string,"parent_comment_id"?: string | null,"post_id"?: string,"text"?: string,"updated_at"?: string,"user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "comments_parent_comment_id_fkey"
      columns: ["parent_comment_id"]
isOneToOne: false
      referencedRelation: "comments"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "comments_post_id_fkey"
      columns: ["post_id"]
isOneToOne: false
      referencedRelation: "posts"
      referencedColumns: ["id"]
    }
                  ]
                },"cook_diffs": {
                  Row: {
                    "ai_distance": string | null,"compared_to_cook_ids": (string)[],"computed_at": string,"cook_id": string,"data": NonNullable<Json>,"model": string,"stale": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_distance"?: string | null,"compared_to_cook_ids"?: (string)[],"computed_at"?: string,"cook_id": string,"data": NonNullable<Json>,"model": string,"stale"?: boolean
                  }
                  Update: {
                    "ai_distance"?: string | null,"compared_to_cook_ids"?: (string)[],"computed_at"?: string,"cook_id"?: string,"data"?: NonNullable<Json>,"model"?: string,"stale"?: boolean
                  }
                  Relationships: [
                    {
      foreignKeyName: "cook_diffs_cook_id_fkey"
      columns: ["cook_id"]
isOneToOne: true
      referencedRelation: "cooks"
      referencedColumns: ["id"]
    }
                  ]
                },"cook_look_invites": {
                  Row: {
                    "cook_id": string,"created_at": string,"invitee_id": string,"notified_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "cook_id": string,"created_at"?: string,"invitee_id": string,"notified_at"?: string | null
                  }
                  Update: {
                    "cook_id"?: string,"created_at"?: string,"invitee_id"?: string,"notified_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "cook_look_invites_cook_id_fkey"
      columns: ["cook_id"]
isOneToOne: false
      referencedRelation: "cooks"
      referencedColumns: ["id"]
    }
                  ]
                },"cook_sources": {
                  Row: {
                    "ancestor_id": string | null,"cook_id": string,"created_at": string,"id": string,"kind": string,"source_cook_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "ancestor_id"?: string | null,"cook_id": string,"created_at"?: string,"id"?: string,"kind": string,"source_cook_id"?: string | null
                  }
                  Update: {
                    "ancestor_id"?: string | null,"cook_id"?: string,"created_at"?: string,"id"?: string,"kind"?: string,"source_cook_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "cook_sources_ancestor_id_fkey"
      columns: ["ancestor_id"]
isOneToOne: false
      referencedRelation: "ancestors"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "cook_sources_cook_id_fkey"
      columns: ["cook_id"]
isOneToOne: false
      referencedRelation: "cooks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "cook_sources_source_cook_id_fkey"
      columns: ["source_cook_id"]
isOneToOne: false
      referencedRelation: "cooks"
      referencedColumns: ["id"]
    }
                  ]
                },"cooks": {
                  Row: {
                    "body": string | null,"cooked_on": string,"created_at": string,"deleted_at": string | null,"distance": string | null,"edited_at": string | null,"id": string,"not_same_dish_key": string | null,"photo_ratio": string | null,"published_at": string | null,"purged_at": string | null,"status": string,"subtitle": string | null,"title": string,"updated_at": string,"user_id": string | null,"version_id": string | null,"visibility": string,"wish_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "body"?: string | null,"cooked_on": string,"created_at"?: string,"deleted_at"?: string | null,"distance"?: string | null,"edited_at"?: string | null,"id": string,"not_same_dish_key"?: string | null,"photo_ratio"?: string | null,"published_at"?: string | null,"purged_at"?: string | null,"status"?: string,"subtitle"?: string | null,"title"?: string,"updated_at"?: string,"user_id"?: string | null,"version_id"?: string | null,"visibility"?: string,"wish_id"?: string | null
                  }
                  Update: {
                    "body"?: string | null,"cooked_on"?: string,"created_at"?: string,"deleted_at"?: string | null,"distance"?: string | null,"edited_at"?: string | null,"id"?: string,"not_same_dish_key"?: string | null,"photo_ratio"?: string | null,"published_at"?: string | null,"purged_at"?: string | null,"status"?: string,"subtitle"?: string | null,"title"?: string,"updated_at"?: string,"user_id"?: string | null,"version_id"?: string | null,"visibility"?: string,"wish_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "cooks_version_id_fkey"
      columns: ["version_id"]
isOneToOne: false
      referencedRelation: "versions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "cooks_wish_id_fkey"
      columns: ["wish_id"]
isOneToOne: false
      referencedRelation: "wishes"
      referencedColumns: ["id"]
    }
                  ]
                },"dict_calendar": {
                  Row: {
                    "data": NonNullable<Json>,"id": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "data": NonNullable<Json>,"id"?: boolean
                  }
                  Update: {
                    "data"?: NonNullable<Json>,"id"?: boolean
                  }
                  Relationships: [
                    
                  ]
                },"dict_equipment_types": {
                  Row: {
                    "aliases": (string)[],"category": string,"deprecated": boolean,"id": string,"name": string,"replaced_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "aliases"?: (string)[],"category": string,"deprecated"?: boolean,"id": string,"name": string,"replaced_by"?: string | null
                  }
                  Update: {
                    "aliases"?: (string)[],"category"?: string,"deprecated"?: boolean,"id"?: string,"name"?: string,"replaced_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "dict_equipment_types_replaced_by_fkey"
      columns: ["replaced_by"]
isOneToOne: false
      referencedRelation: "dict_equipment_types"
      referencedColumns: ["id"]
    }
                  ]
                },"dict_ingredient_guides": {
                  Row: {
                    "data": NonNullable<Json>,"name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "data": NonNullable<Json>,"name": string
                  }
                  Update: {
                    "data"?: NonNullable<Json>,"name"?: string
                  }
                  Relationships: [
                    
                  ]
                },"dict_ingredients": {
                  Row: {
                    "aliases": (string)[],"category": string,"deprecated": boolean,"family": string,"id": string,"name": string,"replaced_by": string | null,"season_months": (number)[]
                  }
                  ComputedFields: never
                  Insert: {
                    "aliases"?: (string)[],"category": string,"deprecated"?: boolean,"family": string,"id": string,"name": string,"replaced_by"?: string | null,"season_months"?: (number)[]
                  }
                  Update: {
                    "aliases"?: (string)[],"category"?: string,"deprecated"?: boolean,"family"?: string,"id"?: string,"name"?: string,"replaced_by"?: string | null,"season_months"?: (number)[]
                  }
                  Relationships: [
                    {
      foreignKeyName: "dict_ingredients_replaced_by_fkey"
      columns: ["replaced_by"]
isOneToOne: false
      referencedRelation: "dict_ingredients"
      referencedColumns: ["id"]
    }
                  ]
                },"dict_techniques": {
                  Row: {
                    "aliases": (string)[],"deprecated": boolean,"id": string,"name": string,"replaced_by": string | null,"technique_group": string
                  }
                  ComputedFields: never
                  Insert: {
                    "aliases"?: (string)[],"deprecated"?: boolean,"id": string,"name": string,"replaced_by"?: string | null,"technique_group": string
                  }
                  Update: {
                    "aliases"?: (string)[],"deprecated"?: boolean,"id"?: string,"name"?: string,"replaced_by"?: string | null,"technique_group"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "dict_techniques_replaced_by_fkey"
      columns: ["replaced_by"]
isOneToOne: false
      referencedRelation: "dict_techniques"
      referencedColumns: ["id"]
    }
                  ]
                },"dict_version": {
                  Row: {
                    "id": boolean,"imported_at": string,"version": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: boolean,"imported_at"?: string,"version": string
                  }
                  Update: {
                    "id"?: boolean,"imported_at"?: string,"version"?: string
                  }
                  Relationships: [
                    
                  ]
                },"dishes": {
                  Row: {
                    "aliases": (string)[],"deprecated": boolean,"emerged_from_version_id": string | null,"id": string,"match_terms": (string)[],"name": string,"origin": string,"relative_ids": (string)[],"replaced_by": string | null,"season_months": (number)[]
                  }
                  ComputedFields: never
                  Insert: {
                    "aliases"?: (string)[],"deprecated"?: boolean,"emerged_from_version_id"?: string | null,"id": string,"match_terms": (string)[],"name": string,"origin": string,"relative_ids"?: (string)[],"replaced_by"?: string | null,"season_months"?: (number)[]
                  }
                  Update: {
                    "aliases"?: (string)[],"deprecated"?: boolean,"emerged_from_version_id"?: string | null,"id"?: string,"match_terms"?: (string)[],"name"?: string,"origin"?: string,"relative_ids"?: (string)[],"replaced_by"?: string | null,"season_months"?: (number)[]
                  }
                  Relationships: [
                    {
      foreignKeyName: "dishes_emerged_from_version_id_fkey"
      columns: ["emerged_from_version_id"]
isOneToOne: false
      referencedRelation: "versions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "dishes_replaced_by_fkey"
      columns: ["replaced_by"]
isOneToOne: false
      referencedRelation: "dishes"
      referencedColumns: ["id"]
    }
                  ]
                },"entitlements": {
                  Row: {
                    "created_at": string,"fair_use_override": Json | null,"plan": string,"updated_at": string,"user_id": string,"valid_until": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"fair_use_override"?: Json | null,"plan"?: string,"updated_at"?: string,"user_id": string,"valid_until"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"fair_use_override"?: Json | null,"plan"?: string,"updated_at"?: string,"user_id"?: string,"valid_until"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"error_logs": {
                  Row: {
                    "analytics_id": string | null,"app_version": string | null,"count": number,"first_at": string,"id": string,"kind": string,"last_at": string,"location": string,"platform": string | null,"severity": string,"source": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analytics_id"?: string | null,"app_version"?: string | null,"count"?: number,"first_at"?: string,"id"?: string,"kind": string,"last_at"?: string,"location": string,"platform"?: string | null,"severity": string,"source": string
                  }
                  Update: {
                    "analytics_id"?: string | null,"app_version"?: string | null,"count"?: number,"first_at"?: string,"id"?: string,"kind"?: string,"last_at"?: string,"location"?: string,"platform"?: string | null,"severity"?: string,"source"?: string
                  }
                  Relationships: [
                    
                  ]
                },"feedback": {
                  Row: {
                    "app_version": string,"created_at": string,"handled_at": string | null,"id": string,"installed": boolean,"kind": string,"message": string,"platform": string,"reply": string | null,"screenshot_count": number,"screenshots_deleted_at": string | null,"status": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "app_version": string,"created_at"?: string,"handled_at"?: string | null,"id": string,"installed": boolean,"kind": string,"message": string,"platform": string,"reply"?: string | null,"screenshot_count"?: number,"screenshots_deleted_at"?: string | null,"status"?: string,"user_id": string
                  }
                  Update: {
                    "app_version"?: string,"created_at"?: string,"handled_at"?: string | null,"id"?: string,"installed"?: boolean,"kind"?: string,"message"?: string,"platform"?: string,"reply"?: string | null,"screenshot_count"?: number,"screenshots_deleted_at"?: string | null,"status"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"friend_code_lookups": {
                  Row: {
                    "created_at": string,"id": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: never,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: never,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"friend_codes": {
                  Row: {
                    "code": string,"created_at": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"created_at"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "code"?: string,"created_at"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"friend_preferences": {
                  Row: {
                    "created_at": string,"friend_id": string,"mute_feed": boolean,"mute_look_invites": boolean,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"friend_id": string,"mute_feed"?: boolean,"mute_look_invites"?: boolean,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"friend_id"?: string,"mute_feed"?: boolean,"mute_look_invites"?: boolean,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"friend_request_declines": {
                  Row: {
                    "declined_at": string,"requester_id": string,"target_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "declined_at"?: string,"requester_id": string,"target_id": string
                  }
                  Update: {
                    "declined_at"?: string,"requester_id"?: string,"target_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"friend_request_waiting": {
                  Row: {
                    "expires_at": string,"requested_at": string,"requester_id": string,"target_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "expires_at": string,"requested_at"?: string,"requester_id": string,"target_id": string
                  }
                  Update: {
                    "expires_at"?: string,"requested_at"?: string,"requester_id"?: string,"target_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"friend_suggestion_dismissals": {
                  Row: {
                    "created_at": string,"dismissed_user_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"dismissed_user_id": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"dismissed_user_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"friendships": {
                  Row: {
                    "accepted_at": string | null,"created_at": string,"id": string,"requested_by": string,"status": string,"user_high_id": string,"user_low_id": string,"via": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string | null,"created_at"?: string,"id"?: string,"requested_by": string,"status": string,"user_high_id": string,"user_low_id": string,"via": string
                  }
                  Update: {
                    "accepted_at"?: string | null,"created_at"?: string,"id"?: string,"requested_by"?: string,"status"?: string,"user_high_id"?: string,"user_low_id"?: string,"via"?: string
                  }
                  Relationships: [
                    
                  ]
                },"invite_code_attempts": {
                  Row: {
                    "created_at": string,"failed_count": number,"last_failed_at": string | null,"locked_until": string | null,"source_hash": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"failed_count"?: number,"last_failed_at"?: string | null,"locked_until"?: string | null,"source_hash": string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"failed_count"?: number,"last_failed_at"?: string | null,"locked_until"?: string | null,"source_hash"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"invites": {
                  Row: {
                    "accepted_at": string | null,"accepted_user_id": string | null,"accepted_via": string | null,"befriend_inviter": boolean,"code_expires_at": string | null,"code_hash": string | null,"counts_toward_quota": boolean,"created_at": string,"expires_at": string,"id": string,"invited_by": string | null,"link_regenerated_at": string | null,"note": string | null,"plan": string,"status": string,"token": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string | null,"accepted_user_id"?: string | null,"accepted_via"?: string | null,"befriend_inviter"?: boolean,"code_expires_at"?: string | null,"code_hash"?: string | null,"counts_toward_quota"?: boolean,"created_at"?: string,"expires_at"?: string,"id": string,"invited_by"?: string | null,"link_regenerated_at"?: string | null,"note"?: string | null,"plan"?: string,"status"?: string,"token"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "accepted_at"?: string | null,"accepted_user_id"?: string | null,"accepted_via"?: string | null,"befriend_inviter"?: boolean,"code_expires_at"?: string | null,"code_hash"?: string | null,"counts_toward_quota"?: boolean,"created_at"?: string,"expires_at"?: string,"id"?: string,"invited_by"?: string | null,"link_regenerated_at"?: string | null,"note"?: string | null,"plan"?: string,"status"?: string,"token"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"join_request_attempts": {
                  Row: {
                    "created_at": string,"id": string,"source_hash": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"source_hash": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"source_hash"?: string
                  }
                  Relationships: [
                    
                  ]
                },"join_requests": {
                  Row: {
                    "cook_id": string | null,"created_at": string,"id": string,"invite_id": string | null,"name": string,"owner_user_id": string,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cook_id"?: string | null,"created_at"?: string,"id"?: string,"invite_id"?: string | null,"name": string,"owner_user_id": string,"status"?: string,"updated_at"?: string
                  }
                  Update: {
                    "cook_id"?: string | null,"created_at"?: string,"id"?: string,"invite_id"?: string | null,"name"?: string,"owner_user_id"?: string,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "join_requests_cook_id_fkey"
      columns: ["cook_id"]
isOneToOne: false
      referencedRelation: "cooks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "join_requests_invite_id_fkey"
      columns: ["invite_id"]
isOneToOne: false
      referencedRelation: "invites"
      referencedColumns: ["id"]
    }
                  ]
                },"notifications": {
                  Row: {
                    "actor_count": number,"actor_ids": (string)[],"alert_codes": (string)[] | null,"created_at": string,"feedback_id": string | null,"id": string,"item_count": number,"post_id": string | null,"push_due_at": string | null,"read_at": string | null,"seasonal_card_id": string | null,"target_cook_id": string | null,"type": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_count"?: number,"actor_ids"?: (string)[],"alert_codes"?: (string)[] | null,"created_at"?: string,"feedback_id"?: string | null,"id"?: string,"item_count"?: number,"post_id"?: string | null,"push_due_at"?: string | null,"read_at"?: string | null,"seasonal_card_id"?: string | null,"target_cook_id"?: string | null,"type": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "actor_count"?: number,"actor_ids"?: (string)[],"alert_codes"?: (string)[] | null,"created_at"?: string,"feedback_id"?: string | null,"id"?: string,"item_count"?: number,"post_id"?: string | null,"push_due_at"?: string | null,"read_at"?: string | null,"seasonal_card_id"?: string | null,"target_cook_id"?: string | null,"type"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notifications_feedback_id_fkey"
      columns: ["feedback_id"]
isOneToOne: false
      referencedRelation: "feedback"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_post_id_fkey"
      columns: ["post_id"]
isOneToOne: false
      referencedRelation: "posts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_seasonal_card_id_fkey"
      columns: ["seasonal_card_id"]
isOneToOne: false
      referencedRelation: "seasonal_cards"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_target_cook_id_fkey"
      columns: ["target_cook_id"]
isOneToOne: false
      referencedRelation: "cooks"
      referencedColumns: ["id"]
    }
                  ]
                },"perf_daily": {
                  Row: {
                    "build_id": string,"day": string,"metric": string,"p50": number,"p75": number,"p95": number,"platform": string,"sample_count": number,"screen": string
                  }
                  ComputedFields: never
                  Insert: {
                    "build_id": string,"day": string,"metric": string,"p50": number,"p75": number,"p95": number,"platform": string,"sample_count": number,"screen": string
                  }
                  Update: {
                    "build_id"?: string,"day"?: string,"metric"?: string,"p50"?: number,"p75"?: number,"p95"?: number,"platform"?: string,"sample_count"?: number,"screen"?: string
                  }
                  Relationships: [
                    
                  ]
                },"perf_samples": {
                  Row: {
                    "app_version": string,"build_id": string,"cached": boolean | null,"created_at": string,"id": string,"installed": boolean,"metric": string,"network": string | null,"paint_ms": number | null,"platform": string,"rating": string,"screen": string,"source": string,"value": number,"wait_ms": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "app_version": string,"build_id"?: string,"cached"?: boolean | null,"created_at"?: string,"id": string,"installed": boolean,"metric": string,"network"?: string | null,"paint_ms"?: number | null,"platform": string,"rating": string,"screen": string,"source": string,"value": number,"wait_ms"?: number | null
                  }
                  Update: {
                    "app_version"?: string,"build_id"?: string,"cached"?: boolean | null,"created_at"?: string,"id"?: string,"installed"?: boolean,"metric"?: string,"network"?: string | null,"paint_ms"?: number | null,"platform"?: string,"rating"?: string,"screen"?: string,"source"?: string,"value"?: number,"wait_ms"?: number | null
                  }
                  Relationships: [
                    
                  ]
                },"photos": {
                  Row: {
                    "caption": string | null,"created_at": string,"edit": Json | null,"feed_path": string,"height": number,"id": string,"owner_id": string,"owner_type": string,"sort_order": number,"storage_path": string,"taken_at": string | null,"thumb_path": string,"updated_at": string,"user_id": string,"width": number
                  }
                  ComputedFields: never
                  Insert: {
                    "caption"?: string | null,"created_at"?: string,"edit"?: Json | null,"feed_path": string,"height": number,"id": string,"owner_id": string,"owner_type": string,"sort_order"?: number,"storage_path": string,"taken_at"?: string | null,"thumb_path": string,"updated_at"?: string,"user_id": string,"width": number
                  }
                  Update: {
                    "caption"?: string | null,"created_at"?: string,"edit"?: Json | null,"feed_path"?: string,"height"?: number,"id"?: string,"owner_id"?: string,"owner_type"?: string,"sort_order"?: number,"storage_path"?: string,"taken_at"?: string | null,"thumb_path"?: string,"updated_at"?: string,"user_id"?: string,"width"?: number
                  }
                  Relationships: [
                    
                  ]
                },"posts": {
                  Row: {
                    "author_id": string | null,"created_at": string,"deleted_at": string | null,"dish_id": string | null,"id": string,"kind": string,"published_at": string,"updated_at": string,"venue_user_id": string | null,"visibility": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"dish_id"?: string | null,"id": string,"kind": string,"published_at": string,"updated_at"?: string,"venue_user_id"?: string | null,"visibility": string
                  }
                  Update: {
                    "author_id"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"dish_id"?: string | null,"id"?: string,"kind"?: string,"published_at"?: string,"updated_at"?: string,"venue_user_id"?: string | null,"visibility"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "posts_dish_id_fkey"
      columns: ["dish_id"]
isOneToOne: false
      referencedRelation: "dishes"
      referencedColumns: ["id"]
    }
                  ]
                },"product_events": {
                  Row: {
                    "analytics_id": string,"app_version": string,"at": string,"id": string,"installed": boolean,"name": string,"platform": string,"props": NonNullable<Json>,"screen": string | null,"session_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analytics_id": string,"app_version": string,"at": string,"id"?: string,"installed": boolean,"name": string,"platform": string,"props"?: NonNullable<Json>,"screen"?: string | null,"session_id": string
                  }
                  Update: {
                    "analytics_id"?: string,"app_version"?: string,"at"?: string,"id"?: string,"installed"?: boolean,"name"?: string,"platform"?: string,"props"?: NonNullable<Json>,"screen"?: string | null,"session_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"product_metrics_monthly": {
                  Row: {
                    "metric": string,"month": string,"sample_size": number,"segment": string,"updated_at": string,"value": number
                  }
                  ComputedFields: never
                  Insert: {
                    "metric": string,"month": string,"sample_size": number,"segment"?: string,"updated_at"?: string,"value": number
                  }
                  Update: {
                    "metric"?: string,"month"?: string,"sample_size"?: number,"segment"?: string,"updated_at"?: string,"value"?: number
                  }
                  Relationships: [
                    
                  ]
                },"push_subscriptions": {
                  Row: {
                    "auth_secret": string,"created_at": string,"endpoint": string,"failure_count": number,"id": string,"last_success_at": string | null,"p256dh": string,"platform": string,"session_id": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "auth_secret": string,"created_at"?: string,"endpoint": string,"failure_count"?: number,"id"?: string,"last_success_at"?: string | null,"p256dh": string,"platform": string,"session_id"?: string | null,"user_id": string
                  }
                  Update: {
                    "auth_secret"?: string,"created_at"?: string,"endpoint"?: string,"failure_count"?: number,"id"?: string,"last_success_at"?: string | null,"p256dh"?: string,"platform"?: string,"session_id"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"reaction_notices": {
                  Row: {
                    "actor_id": string,"created_at": string,"post_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id": string,"created_at"?: string,"post_id": string
                  }
                  Update: {
                    "actor_id"?: string,"created_at"?: string,"post_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reaction_notices_post_id_fkey"
      columns: ["post_id"]
isOneToOne: false
      referencedRelation: "posts"
      referencedColumns: ["id"]
    }
                  ]
                },"reactions": {
                  Row: {
                    "created_at": string,"id": string,"kind": string,"post_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"kind": string,"post_id": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"kind"?: string,"post_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reactions_post_id_fkey"
      columns: ["post_id"]
isOneToOne: false
      referencedRelation: "posts"
      referencedColumns: ["id"]
    }
                  ]
                },"seasonal_cards": {
                  Row: {
                    "body": string,"created_at": string,"edited_at": string | null,"id": string,"month": number,"published_at": string | null,"source": string,"status": string,"title": string,"updated_at": string,"year": number
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"created_at"?: string,"edited_at"?: string | null,"id"?: string,"month": number,"published_at"?: string | null,"source": string,"status"?: string,"title": string,"updated_at"?: string,"year": number
                  }
                  Update: {
                    "body"?: string,"created_at"?: string,"edited_at"?: string | null,"id"?: string,"month"?: number,"published_at"?: string | null,"source"?: string,"status"?: string,"title"?: string,"updated_at"?: string,"year"?: number
                  }
                  Relationships: [
                    
                  ]
                },"seasonal_links": {
                  Row: {
                    "created_at": string,"hidden_at": string | null,"id": string,"item_name": string,"month": number,"position": number,"published_month": string | null,"source": string,"title": string,"updated_at": string,"url": string,"year": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"hidden_at"?: string | null,"id"?: string,"item_name": string,"month": number,"position": number,"published_month"?: string | null,"source": string,"title": string,"updated_at"?: string,"url": string,"year": number
                  }
                  Update: {
                    "created_at"?: string,"hidden_at"?: string | null,"id"?: string,"item_name"?: string,"month"?: number,"position"?: number,"published_month"?: string | null,"source"?: string,"title"?: string,"updated_at"?: string,"url"?: string,"year"?: number
                  }
                  Relationships: [
                    
                  ]
                },"share_links": {
                  Row: {
                    "cook_id": string,"created_at": string,"id": string,"og_image_id": string | null,"revoked_at": string | null,"token": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cook_id": string,"created_at"?: string,"id"?: string,"og_image_id"?: string | null,"revoked_at"?: string | null,"token"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "cook_id"?: string,"created_at"?: string,"id"?: string,"og_image_id"?: string | null,"revoked_at"?: string | null,"token"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "share_links_cook_id_fkey"
      columns: ["cook_id"]
isOneToOne: false
      referencedRelation: "cooks"
      referencedColumns: ["id"]
    }
                  ]
                },"unmatched_dish_names": {
                  Row: {
                    "cook_count": number,"last_seen_at": string,"name": string,"name_key": string,"review_status": string,"suggested_name": string | null,"updated_at": string,"user_count": number
                  }
                  ComputedFields: never
                  Insert: {
                    "cook_count": number,"last_seen_at": string,"name": string,"name_key": string,"review_status"?: string,"suggested_name"?: string | null,"updated_at"?: string,"user_count": number
                  }
                  Update: {
                    "cook_count"?: number,"last_seen_at"?: string,"name"?: string,"name_key"?: string,"review_status"?: string,"suggested_name"?: string | null,"updated_at"?: string,"user_count"?: number
                  }
                  Relationships: [
                    
                  ]
                },"user_identities": {
                  Row: {
                    "bio": string | null,"created_at": string,"display_name": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bio"?: string | null,"created_at"?: string,"display_name"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "bio"?: string | null,"created_at"?: string,"display_name"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"user_profiles": {
                  Row: {
                    "ai_paused": boolean,"created_at": string,"invite_id": string | null,"last_active_at": string | null,"role": string,"status": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_paused"?: boolean,"created_at"?: string,"invite_id"?: string | null,"last_active_at"?: string | null,"role"?: string,"status"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "ai_paused"?: boolean,"created_at"?: string,"invite_id"?: string | null,"last_active_at"?: string | null,"role"?: string,"status"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "user_profiles_invite_id_fkey"
      columns: ["invite_id"]
isOneToOne: false
      referencedRelation: "invites"
      referencedColumns: ["id"]
    }
                  ]
                },"user_settings": {
                  Row: {
                    "analytics_opt_out": boolean,"created_at": string,"default_visibility": string,"feed_order": string,"feed_recap_seen_at": string | null,"feed_seen_at": string | null,"feed_seen_post_id": string | null,"invite_card": NonNullable<Json>,"notifications_seen_at": string | null,"notify": NonNullable<Json>,"onboarding_completed_at": string | null,"onboarding_completed_steps": (string)[],"prompt_cards": NonNullable<Json>,"seen_hints": (string)[],"share_wish_by_default": boolean,"show_suggestions": boolean,"suggest_me": boolean,"suggestion_card": NonNullable<Json>,"suggestions_seen_at": string | null,"timezone": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analytics_opt_out"?: boolean,"created_at"?: string,"default_visibility"?: string,"feed_order"?: string,"feed_recap_seen_at"?: string | null,"feed_seen_at"?: string | null,"feed_seen_post_id"?: string | null,"invite_card"?: NonNullable<Json>,"notifications_seen_at"?: string | null,"notify"?: NonNullable<Json>,"onboarding_completed_at"?: string | null,"onboarding_completed_steps"?: (string)[],"prompt_cards"?: NonNullable<Json>,"seen_hints"?: (string)[],"share_wish_by_default"?: boolean,"show_suggestions"?: boolean,"suggest_me"?: boolean,"suggestion_card"?: NonNullable<Json>,"suggestions_seen_at"?: string | null,"timezone"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "analytics_opt_out"?: boolean,"created_at"?: string,"default_visibility"?: string,"feed_order"?: string,"feed_recap_seen_at"?: string | null,"feed_seen_at"?: string | null,"feed_seen_post_id"?: string | null,"invite_card"?: NonNullable<Json>,"notifications_seen_at"?: string | null,"notify"?: NonNullable<Json>,"onboarding_completed_at"?: string | null,"onboarding_completed_steps"?: (string)[],"prompt_cards"?: NonNullable<Json>,"seen_hints"?: (string)[],"share_wish_by_default"?: boolean,"show_suggestions"?: boolean,"suggest_me"?: boolean,"suggestion_card"?: NonNullable<Json>,"suggestions_seen_at"?: string | null,"timezone"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"versions": {
                  Row: {
                    "branched_from_version_id": string | null,"continued_from_cook_id": string | null,"created_at": string,"dish_id": string | null,"dish_matched_by": string | null,"id": string,"label": string | null,"starred_cook_id": string | null,"updated_at": string,"user_id": string | null,"venue_user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "branched_from_version_id"?: string | null,"continued_from_cook_id"?: string | null,"created_at"?: string,"dish_id"?: string | null,"dish_matched_by"?: string | null,"id": string,"label"?: string | null,"starred_cook_id"?: string | null,"updated_at"?: string,"user_id"?: string | null,"venue_user_id"?: string | null
                  }
                  Update: {
                    "branched_from_version_id"?: string | null,"continued_from_cook_id"?: string | null,"created_at"?: string,"dish_id"?: string | null,"dish_matched_by"?: string | null,"id"?: string,"label"?: string | null,"starred_cook_id"?: string | null,"updated_at"?: string,"user_id"?: string | null,"venue_user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "versions_branched_from_version_id_fkey"
      columns: ["branched_from_version_id"]
isOneToOne: false
      referencedRelation: "versions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "versions_continued_from_cook_fkey"
      columns: ["continued_from_cook_id"]
isOneToOne: false
      referencedRelation: "cooks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "versions_dish_id_fkey"
      columns: ["dish_id"]
isOneToOne: false
      referencedRelation: "dishes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "versions_starred_cook_fkey"
      columns: ["starred_cook_id"]
isOneToOne: false
      referencedRelation: "cooks"
      referencedColumns: ["id"]
    }
                  ]
                },"wish_collection_items": {
                  Row: {
                    "collection_id": string,"created_at": string,"user_id": string,"wish_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "collection_id": string,"created_at"?: string,"user_id": string,"wish_id": string
                  }
                  Update: {
                    "collection_id"?: string,"created_at"?: string,"user_id"?: string,"wish_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "wish_collection_items_collection_id_fkey"
      columns: ["collection_id"]
isOneToOne: false
      referencedRelation: "wish_collections"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "wish_collection_items_wish_id_fkey"
      columns: ["wish_id"]
isOneToOne: false
      referencedRelation: "wishes"
      referencedColumns: ["id"]
    }
                  ]
                },"wish_collections": {
                  Row: {
                    "created_at": string,"deleted_at": string | null,"id": string,"name": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"deleted_at"?: string | null,"id": string,"name": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"deleted_at"?: string | null,"id"?: string,"name"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"wishes": {
                  Row: {
                    "ancestor_id": string | null,"cooked_cook_id": string | null,"created_at": string,"deleted_at": string | null,"dish_id": string | null,"done_at": string | null,"id": string,"note": string | null,"share_text": string | null,"shared_to_feed": boolean,"source_cook_id": string | null,"source_wish_id": string | null,"title": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ancestor_id"?: string | null,"cooked_cook_id"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"dish_id"?: string | null,"done_at"?: string | null,"id": string,"note"?: string | null,"share_text"?: string | null,"shared_to_feed"?: boolean,"source_cook_id"?: string | null,"source_wish_id"?: string | null,"title": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "ancestor_id"?: string | null,"cooked_cook_id"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"dish_id"?: string | null,"done_at"?: string | null,"id"?: string,"note"?: string | null,"share_text"?: string | null,"shared_to_feed"?: boolean,"source_cook_id"?: string | null,"source_wish_id"?: string | null,"title"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "wishes_ancestor_id_fkey"
      columns: ["ancestor_id"]
isOneToOne: false
      referencedRelation: "ancestors"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "wishes_cooked_cook_id_fkey"
      columns: ["cooked_cook_id"]
isOneToOne: false
      referencedRelation: "cooks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "wishes_dish_id_fkey"
      columns: ["dish_id"]
isOneToOne: false
      referencedRelation: "dishes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "wishes_source_cook_id_fkey"
      columns: ["source_cook_id"]
isOneToOne: false
      referencedRelation: "cooks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "wishes_source_wish_id_fkey"
      columns: ["source_wish_id"]
isOneToOne: false
      referencedRelation: "wishes"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "accept_join_request":
{ Args: { "p_id": string,"p_invite_id": string }; Returns: {
              "expires_at": string,"invite_id": string,"token": string
            }[]
                           },
"add_comment":
{ Args: { "p_id": string,"p_parent_id"?: string,"p_post_id": string,"p_text": string }; Returns: {
              "created_at": string,
"deleted_at": string | null,
"deleted_by": string | null,
"id": string,
"parent_comment_id": string | null,
"post_id": string,
"text": string,
"updated_at": string,
"user_id": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "comments"
        isOneToOne: true
        isSetofReturn: false
      } },
"add_wish":
{ Args: { "p_ancestor_id"?: string,"p_collection_ids"?: (string)[],"p_dish_id"?: string,"p_id": string,"p_note"?: string,"p_share_text"?: string,"p_shared"?: boolean,"p_source_cook_id"?: string,"p_source_wish_id"?: string,"p_title": string }; Returns: {
              "ancestor_id": string | null,
"cooked_cook_id": string | null,
"created_at": string,
"deleted_at": string | null,
"dish_id": string | null,
"done_at": string | null,
"id": string,
"note": string | null,
"share_text": string | null,
"shared_to_feed": boolean,
"source_cook_id": string | null,
"source_wish_id": string | null,
"title": string,
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "wishes"
        isOneToOne: true
        isSetofReturn: false
      } },
"admin_correct_dish":
{ Args: { "p_admin": string,"p_dish_id": string,"p_name": string }; Returns: undefined
                           },
"admin_create_invite":
{ Args: { "p_admin": string,"p_befriend_inviter"?: boolean,"p_id": string,"p_note"?: string,"p_plan"?: string }; Returns: {
              "expires_at": string,"invite_id": string,"token": string
            }[]
                           },
"admin_extend_invite":
{ Args: { "p_admin": string,"p_days": number,"p_invite_id": string }; Returns: string
                           },
"admin_get_ai_protection":
{ Args: { "p_admin": string }; Returns: Json
                           },
"admin_get_ai_usage":
{ Args: { "p_admin": string,"p_now"?: string }; Returns: Json
                           },
"admin_get_config":
{ Args: { "p_admin": string }; Returns: Json
                           },
"admin_get_engagement":
{ Args: { "p_admin": string }; Returns: Json
                           },
"admin_get_gates":
{ Args: { "p_admin": string }; Returns: Json
                           },
"admin_get_overview":
{ Args: { "p_admin": string }; Returns: Json
                           },
"admin_get_perf":
{ Args: { "p_admin": string,"p_days"?: number,"p_installed"?: boolean,"p_platform"?: string }; Returns: Json
                           },
"admin_get_product_metrics":
{ Args: { "p_admin": string }; Returns: Json
                           },
"admin_is_admin":
{ Args: { "p_user": string }; Returns: boolean
                           },
"admin_list_ai_alerts":
{ Args: { "p_admin": string,"p_before"?: string,"p_limit"?: number,"p_status"?: string }; Returns: Json
                           },
"admin_list_ai_matched_dishes":
{ Args: { "p_admin": string,"p_limit"?: number }; Returns: Json
                           },
"admin_list_audit_logs":
{ Args: { "p_admin": string,"p_before"?: string,"p_limit"?: number }; Returns: Json
                           },
"admin_list_disputed_dishes":
{ Args: { "p_admin": string,"p_limit"?: number }; Returns: Json
                           },
"admin_list_errors":
{ Args: { "p_admin": string,"p_critical_only"?: boolean,"p_days"?: number }; Returns: Json
                           },
"admin_list_feedback":
{ Args: { "p_admin": string,"p_before_created_at"?: string,"p_before_id"?: string,"p_limit"?: number,"p_status"?: string }; Returns: {
              "app_version": string,"avatar_path": string,"created_at": string,"display_name": string,"handled_at": string,"id": string,"installed": boolean,"kind": string,"message": string,"platform": string,"reply": string,"screenshot_count": number,"screenshots_deleted_at": string,"status": string,"user_id": string
            }[]
                           },
"admin_list_invites":
{ Args: { "p_admin": string }; Returns: Json
                           },
"admin_list_seasonal_cards":
{ Args: { "p_admin": string }; Returns: {
              "body": string,"edited_at": string,"holidays": Json,"id": string,"links": Json,"long_weekends": Json,"month": number,"published_at": string,"source": string,"status": string,"title": string,"year": number
            }[]
                           },
"admin_list_unmatched_dishes":
{ Args: { "p_admin": string,"p_status"?: string }; Returns: Json
                           },
"admin_list_users":
{ Args: { "p_admin": string }; Returns: Json
                           },
"admin_mark_errors_seen":
{ Args: { "p_admin": string }; Returns: Json
                           },
"admin_regenerate_invite":
{ Args: { "p_admin": string,"p_invite_id": string }; Returns: {
              "expires_at": string,"invite_id": string,"token": string
            }[]
                           },
"admin_resolve_ai_alert":
{ Args: { "p_admin": string,"p_alert_id": string,"p_resolution": string }; Returns: undefined
                           },
"admin_resolve_feedback":
{ Args: { "p_admin": string,"p_id": string,"p_reply"?: string }; Returns: undefined
                           },
"admin_review_dish_name":
{ Args: { "p_admin": string,"p_name_key": string,"p_status": string }; Returns: undefined
                           },
"admin_revoke_invite":
{ Args: { "p_admin": string,"p_invite_id": string }; Returns: undefined
                           },
"admin_set_seasonal_link_hidden":
{ Args: { "p_admin": string,"p_hidden": boolean,"p_id": string }; Returns: undefined
                           },
"admin_set_user_ai_paused":
{ Args: { "p_admin": string,"p_paused": boolean,"p_user_id": string }; Returns: undefined
                           },
"admin_set_user_fair_use":
{ Args: { "p_admin": string,"p_clear"?: boolean,"p_daily_usd"?: number,"p_monthly_usd"?: number,"p_user_id": string }; Returns: Json
                           },
"admin_set_user_plan":
{ Args: { "p_admin": string,"p_plan": string,"p_user_id": string }; Returns: undefined
                           },
"admin_set_user_status":
{ Args: { "p_admin": string,"p_status": string,"p_user_id": string }; Returns: undefined
                           },
"admin_update_ai_protection":
{ Args: { "p_admin": string,"p_protection": Json }; Returns: Json
                           },
"admin_update_config":
{ Args: { "p_admin": string,"p_ai_enabled"?: boolean,"p_ai_monthly_budget_usd"?: number,"p_invite_quota"?: number,"p_max_users"?: number,"p_soft_delete_retention_days"?: number }; Returns: Json
                           },
"admin_update_seasonal_card":
{ Args: { "p_admin": string,"p_body": string,"p_id": string,"p_title": string }; Returns: undefined
                           },
"ai_budget_state":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"ai_get_context":
{ Args: { "p_user": string }; Returns: Json
                           },
"ai_guard_check":
{ Args: { "p_background"?: boolean,"p_now"?: string,"p_user": string }; Returns: Json
                           },
"ai_record_outcome":
{ Args: { "p_outcome": string,"p_task": string,"p_user": string }; Returns: undefined
                           },
"ai_record_usage":
{ Args: { "p_cache_read_tokens": number,"p_cache_write_tokens": number,"p_cost_usd": number,"p_input_hash"?: string,"p_input_ratio"?: number,"p_input_tokens": number,"p_latency_ms"?: number,"p_model": string,"p_now"?: string,"p_ok": boolean,"p_output_tokens": number,"p_session_id"?: string,"p_task": string,"p_user": string }; Returns: undefined
                           },
"avatar_paths":
{ Args: { "p_user_ids": (string)[] }; Returns: {
              "thumb_path": string,"user_id": string
            }[]
                           },
"befriend_via_invite":
{ Args: { "p_token": string }; Returns: string
                           },
"block_user":
{ Args: { "p_user_id": string }; Returns: undefined
                           },
"calendar_dataset_response":
{ Args: { "p_id": number }; Returns: Json
                           },
"can_import_google_avatar":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"claim_background_jobs":
{ Args: { "p_kind": string,"p_limit"?: number }; Returns: Json
                           },
"close_invite_card":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"close_prompt_card":
{ Args: { "p_done"?: boolean,"p_kind": string }; Returns: undefined
                           },
"close_suggestion_card":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"comment_hearts":
{ Args: { "p_post_id": string }; Returns: {
              "by_host": boolean,"comment_id": string,"count": number,"mine": boolean
            }[]
                           },
"comment_reactors":
{ Args: { "p_comment_id": string }; Returns: {
              "created_at": string,"display_name": string,"kind": string,"level": string,"person": number,"user_id": string
            }[]
                           },
"complete_dish_review":
{ Args: { "p_items"?: Json,"p_job": string,"p_model"?: string }; Returns: number
                           },
"complete_google_signup":
{ Args: { "p_display_name"?: string,"p_timezone"?: string,"p_token": string }; Returns: undefined
                           },
"complete_organize_cook":
{ Args: { "p_job": string,"p_result"?: Json }; Returns: string
                           },
"complete_seasonal_draft":
{ Args: { "p_body"?: string,"p_job": string,"p_title"?: string }; Returns: string
                           },
"complete_seasonal_links":
{ Args: { "p_job": string,"p_links": Json }; Returns: number
                           },
"cook_also_cooked_list":
{ Args: { "p_before_id"?: string,"p_before_on"?: string,"p_cook_id": string,"p_limit"?: number }; Returns: {
              "display_name": string,"entry_id": string,"entry_kind": string,"has_more": boolean,"on_date": string,"thumb_path": string,"title": string,"user_id": string,"who": string
            }[]
                           },
"cook_my_cooked":
{ Args: { "p_cook_id": string }; Returns: {
              "last_id": string,"last_kind": string,"last_on": string,"multiple": boolean,"relation": string
            }[]
                           },
"cook_my_cooked_list":
{ Args: { "p_before_id"?: string,"p_before_on"?: string,"p_cook_id": string,"p_limit"?: number }; Returns: {
              "entry_id": string,"entry_kind": string,"has_more": boolean,"on_date": string,"thumb_path": string,"title": string
            }[]
                           },
"cook_my_wish":
{ Args: { "p_cook_id": string }; Returns: {
              "added_at": string,"relation": string,"wish_id": string
            }[]
                           },
"cook_page_extras":
{ Args: { "p_cook_id": string }; Returns: Json
                           },
"cook_uses":
{ Args: { "p_cook_id": string }; Returns: {
              "author_id": string,"cook_id": string,"cooked_on": string,"direction": string,"is_deleted": boolean,"source_id": string,"subtitle": string,"thumb_path": string,"title": string
            }[]
                           },
"create_invite":
{ Args: { "p_befriend_inviter"?: boolean,"p_id": string,"p_invited_by"?: string,"p_note"?: string,"p_plan"?: string }; Returns: {
              "expires_at": string,"invite_id": string,"token": string
            }[]
                           },
"create_wish_collection":
{ Args: { "p_id": string,"p_name": string }; Returns: {
              "created_at": string,
"deleted_at": string | null,
"id": string,
"name": string,
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "wish_collections"
        isOneToOne: true
        isSetofReturn: false
      } },
"delete_comment":
{ Args: { "p_id": string }; Returns: undefined
                           },
"delete_cook":
{ Args: { "p_id": string }; Returns: undefined
                           },
"delete_wish":
{ Args: { "p_id": string }; Returns: undefined
                           },
"delete_wish_collection":
{ Args: { "p_id": string }; Returns: undefined
                           },
"deletion_retention_days":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"discard_draft":
{ Args: { "p_expected_updated_at"?: string,"p_id": string }; Returns: undefined
                           },
"dish_name_in_text":
{ Args: { "p_text": string }; Returns: string
                           },
"dish_review_context":
{ Args: { "p_job": string }; Returns: Json
                           },
"dismiss_friend_suggestion":
{ Args: { "p_user_id": string }; Returns: undefined
                           },
"dismiss_join_request":
{ Args: { "p_id": string }; Returns: undefined
                           },
"draft_expiry":
{ Args: Record<PropertyKey, never>; Returns: {
              "draft_expiry_not_before": string,"draft_retention_days": number
            }[]
                           },
"enable_public_share":
{ Args: { "p_cook_id": string }; Returns: {
              "cook_id": string,
"created_at": string,
"id": string,
"og_image_id": string | null,
"revoked_at": string | null,
"token": string,
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "share_links"
        isOneToOne: true
        isSetofReturn: false
      } },
"fail_background_job":
{ Args: { "p_code": string,"p_id": string,"p_retry"?: boolean }; Returns: undefined
                           },
"feed_page":
{ Args: { "p_before_id"?: string,"p_before_published_at"?: string,"p_limit"?: number }; Returns: {
              "author_id": string,"author_name": string,"avatars": Json,"cook": Json,"has_more": boolean,"kind": string,"member_joined": Json,"post_id": string,"published_at": string,"seasonal": Json,"wish": Json
            }[]
                           },
"feed_recap":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"feed_recap_peek":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"feed_status":
{ Args: Record<PropertyKey, never>; Returns: {
              "has_new": boolean,"latest_post_id": string,"latest_published_at": string,"seen_post_id": string,"seen_published_at": string
            }[]
                           },
"find_ancestor":
{ Args: { "p_key": string }; Returns: {
              "created_at": string,
"domain": string,
"embeddable": boolean,
"fetch_status": string,
"fetched_at": string,
"id": string,
"key": string,
"kind": string,
"site_name": string | null,
"thumbnail_url": string | null,
"title": string | null,
"updated_at": string,
"url": string
            }
                          SetofOptions: {
        from: "*"
        to: "ancestors"
        isOneToOne: true
        isSetofReturn: false
      } },
"find_by_friend_code":
{ Args: { "p_code": string }; Returns: {
              "display_name": string,"result": string,"user_id": string
            }[]
                           },
"friend_suggestions":
{ Args: Record<PropertyKey, never>; Returns: {
              "display_name": string,"more_mutuals": boolean,"mutual_ids": (string)[],"mutual_names": (string)[],"user_id": string
            }[]
                           },
"has_new_suggestions":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"has_unread_notifications":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"hide_welcome_post":
{ Args: { "p_post_id": string }; Returns: undefined
                           },
"hook_before_user_created":
{ Args: { "event": Json }; Returns: Json
                           },
"invite_card":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"invite_inviter_name":
{ Args: { "p_invite_id": string }; Returns: string
                           },
"invite_preview":
{ Args: { "p_invite_id": string }; Returns: Json
                           },
"list_ancestors_to_refresh":
{ Args: { "p_after"?: string,"p_limit"?: number }; Returns: {
              "id": string,"key": string,"url": string
            }[]
                           },
"list_stale_feedback_screenshots":
{ Args: { "p_limit"?: number }; Returns: string[]
                           },
"list_stale_share_previews":
{ Args: { "p_limit"?: number }; Returns: string[]
                           },
"log_error":
{ Args: { "p_app_version"?: string,"p_kind": string,"p_location": string,"p_platform"?: string,"p_severity": string }; Returns: undefined
                           },
"look_invite_suggestions":
{ Args: { "p_cook_id"?: string,"p_wish_id"?: string }; Returns: {
              "friend_id": string,"reason": string
            }[]
                           },
"mark_feed_recap_seen":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"mark_feed_seen":
{ Args: { "p_post_id"?: string }; Returns: undefined
                           },
"mark_feedback_screenshots_deleted":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"mark_notifications_read":
{ Args: { "p_ids"?: (string)[] }; Returns: undefined
                           },
"mark_notifications_seen":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"mark_suggestions_seen":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"mark_wish_done":
{ Args: { "p_id": string }; Returns: {
              "ancestor_id": string | null,
"cooked_cook_id": string | null,
"created_at": string,
"deleted_at": string | null,
"dish_id": string | null,
"done_at": string | null,
"id": string,
"note": string | null,
"share_text": string | null,
"shared_to_feed": boolean,
"source_cook_id": string | null,
"source_wish_id": string | null,
"title": string,
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "wishes"
        isOneToOne: true
        isSetofReturn: false
      } },
"mutual_friends_preview":
{ Args: { "p_user_id": string }; Returns: {
              "more_mutuals": boolean,"mutual_names": (string)[]
            }[]
                           },
"my_blocks":
{ Args: Record<PropertyKey, never>; Returns: {
              "blocked_user_id": string,"created_at": string,"display_name": string
            }[]
                           },
"my_dishes":
{ Args: Record<PropertyKey, never>; Returns: {
              "cook_count": number,"cover_cook_id": string,"cover_photo_id": string,"cover_thumb_path": string,"dish_id": string,"dish_name": string,"first_cooked_on": string,"group_key": string,"last_cook_id": string,"last_cooked_on": string,"last_title": string,"versions": Json
            }[]
                           },
"my_feedback":
{ Args: { "p_id": string }; Returns: {
              "created_at": string,"kind": string,"message": string,"reply": string
            }[]
                           },
"my_friend_cards":
{ Args: Record<PropertyKey, never>; Returns: {
              "avatar_path": string,"bio": string,"display_name": string,"friend_id": string,"joined_at": string,"lines": Json,"look_muted": boolean,"muted": boolean
            }[]
                           },
"my_friend_code":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"my_friend_requests":
{ Args: Record<PropertyKey, never>; Returns: {
              "created_at": string,"display_name": string,"friendship_id": string,"more_mutuals": boolean,"mutual_ids": (string)[],"mutual_names": (string)[],"user_id": string
            }[]
                           },
"my_friends":
{ Args: Record<PropertyKey, never>; Returns: {
              "avatar_path": string,"display_name": string,"friend_id": string,"latest_cook_title": string,"look_muted": boolean,"muted": boolean
            }[]
                           },
"my_inviter":
{ Args: Record<PropertyKey, never>; Returns: {
              "display_name": string,"user_id": string
            }[]
                           },
"my_invites":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"my_join_requests":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"my_notifications":
{ Args: { "p_before_id"?: string,"p_before_updated_at"?: string,"p_limit"?: number }; Returns: {
              "actor_count": number,"actor_names": (string)[],"feedback_id": string,"id": string,"item_count": number,"post_id": string,"post_kind": string,"post_title": string,"reaction_kinds": (string)[],"read_at": string,"seasonal": Json,"target_cook_id": string,"type": string,"updated_at": string
            }[]
                           },
"my_sent_friend_requests":
{ Args: Record<PropertyKey, never>; Returns: {
              "created_at": string,"display_name": string,"more_mutuals": boolean,"mutual_ids": (string)[],"mutual_names": (string)[],"user_id": string
            }[]
                           },
"my_wish_collections":
{ Args: Record<PropertyKey, never>; Returns: {
              "cover_wish_ids": (string)[],"created_at": string,"done_count": number,"id": string,"name": string,"open_count": number
            }[]
                           },
"my_wish_list":
{ Args: Record<PropertyKey, never>; Returns: {
              "ancestor": Json,"companions": Json,"cooked": Json,"source": Json,"wish": Json
            }[]
                           },
"open_share_link":
{ Args: { "p_token": string }; Returns: string
                           },
"organize_cook_context":
{ Args: { "p_job": string }; Returns: Json
                           },
"person_dishes":
{ Args: { "p_user_id": string }; Returns: {
              "cook_count": number,"cover_cook_id": string,"cover_photo_id": string,"cover_thumb_path": string,"dish_id": string,"dish_name": string,"first_cooked_on": string,"group_key": string,"last_cook_id": string,"last_cooked_on": string,"last_title": string,"versions": Json
            }[]
                           },
"person_page":
{ Args: { "p_user_id": string }; Returns: {
              "bio": string,"display_name": string,"look_muted": boolean,"muted": boolean
            }[]
                           },
"person_wishes":
{ Args: { "p_before_id"?: string,"p_before_published_at"?: string,"p_limit"?: number,"p_user_id": string }; Returns: {
              "author_id": string,"author_name": string,"has_more": boolean,"post_id": string,"published_at": string,"wish": Json
            }[]
                           },
"post_card":
{ Args: { "p_post_id": string }; Returns: {
              "author_id": string,"author_name": string,"kind": string,"member_joined": Json,"post_id": string,"published_at": string,"wish": Json
            }[]
                           },
"post_reactors":
{ Args: { "p_post_id": string }; Returns: {
              "created_at": string,"display_name": string,"kind": string,"level": string,"person": number,"user_id": string
            }[]
                           },
"post_social":
{ Args: { "p_post_ids": (string)[] }; Returns: {
              "comment_count": number,"latest_comment": Json,"post_id": string,"preview_comments": Json,"reactions": Json,"reactor_count": number
            }[]
                           },
"prompt_card":
{ Args: { "p_asked"?: boolean,"p_kind": string }; Returns: Json
                           },
"public_cook":
{ Args: { "p_token": string }; Returns: Json
                           },
"public_cook_og":
{ Args: { "p_token": string }; Returns: Json
                           },
"publish_cook":
{ Args: { "p_expected_updated_at"?: string,"p_id": string,"p_photos"?: Json }; Returns: Json
                           },
"push_prepare":
{ Args: { "p_notification_id": string }; Returns: Json
                           },
"push_prepare_seasonal":
{ Args: { "p_card_id": string }; Returns: Json
                           },
"push_report":
{ Args: { "p_results": Json }; Returns: undefined
                           },
"rate_check":
{ Args: { "p_now"?: string,"p_per_hour": number,"p_per_minute": number,"p_scope": string,"p_user": string }; Returns: boolean
                           },
"redeem_invite_code":
{ Args: { "p_code_hash": string,"p_source_hash": string }; Returns: {
              "invite_id": string,"locked_until": string,"result": string,"token": string
            }[]
                           },
"regenerate_friend_code":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"release_background_jobs":
{ Args: { "p_delay_seconds"?: number,"p_ids": (string)[] }; Returns: undefined
                           },
"remove_friend":
{ Args: { "p_friend_id": string }; Returns: undefined
                           },
"rename_wish_collection":
{ Args: { "p_id": string,"p_name": string }; Returns: {
              "created_at": string,
"deleted_at": string | null,
"id": string,
"name": string,
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "wish_collections"
        isOneToOne: true
        isSetofReturn: false
      } },
"request_calendar_dataset":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"respond_friend_request":
{ Args: { "p_accept": boolean,"p_friendship_id": string }; Returns: string
                           },
"restore_cook":
{ Args: { "p_id": string }; Returns: {
              "body": string | null,
"cooked_on": string,
"created_at": string,
"deleted_at": string | null,
"distance": string | null,
"edited_at": string | null,
"id": string,
"not_same_dish_key": string | null,
"photo_ratio": string | null,
"published_at": string | null,
"purged_at": string | null,
"status": string,
"subtitle": string | null,
"title": string,
"updated_at": string,
"user_id": string | null,
"version_id": string | null,
"visibility": string,
"wish_id": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "cooks"
        isOneToOne: true
        isSetofReturn: false
      } },
"restore_wish":
{ Args: { "p_id": string }; Returns: {
              "ancestor_id": string | null,
"cooked_cook_id": string | null,
"created_at": string,
"deleted_at": string | null,
"dish_id": string | null,
"done_at": string | null,
"id": string,
"note": string | null,
"share_text": string | null,
"shared_to_feed": boolean,
"source_cook_id": string | null,
"source_wish_id": string | null,
"title": string,
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "wishes"
        isOneToOne: true
        isSetofReturn: false
      } },
"restore_wish_collection":
{ Args: { "p_id": string }; Returns: {
              "created_at": string,
"deleted_at": string | null,
"id": string,
"name": string,
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "wish_collections"
        isOneToOne: true
        isSetofReturn: false
      } },
"revoke_invite":
{ Args: { "p_invite_id": string }; Returns: undefined
                           },
"save_calendar_days":
{ Args: { "p_days": Json,"p_job"?: string }; Returns: undefined
                           },
"save_cook":
{ Args: { "p_expected_updated_at"?: string,"p_fields"?: Json,"p_id": string,"p_look_invites"?: (string)[],"p_photos"?: Json,"p_sources"?: Json,"p_version"?: Json }; Returns: {
              "body": string | null,
"cooked_on": string,
"created_at": string,
"deleted_at": string | null,
"distance": string | null,
"edited_at": string | null,
"id": string,
"not_same_dish_key": string | null,
"photo_ratio": string | null,
"published_at": string | null,
"purged_at": string | null,
"status": string,
"subtitle": string | null,
"title": string,
"updated_at": string,
"user_id": string | null,
"version_id": string | null,
"visibility": string,
"wish_id": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "cooks"
        isOneToOne: true
        isSetofReturn: false
      } },
"seasonal_card_months":
{ Args: Record<PropertyKey, never>; Returns: {
              "id": string,"month": number,"year": number
            }[]
                           },
"seasonal_card_page":
{ Args: { "p_month": number,"p_year": number }; Returns: {
              "body": string,"days": Json,"has_next": boolean,"has_prev": boolean,"holidays": Json,"links": Json,"long_weekends": Json,"month": number,"post_id": string,"published_at": string,"title": string,"year": number
            }[]
                           },
"seasonal_draft_context":
{ Args: { "p_job": string }; Returns: Json
                           },
"seasonal_links_context":
{ Args: { "p_job": string }; Returns: Json
                           },
"send_friend_request":
{ Args: { "p_user_id": string }; Returns: string
                           },
"send_friend_request_by_code":
{ Args: { "p_code": string }; Returns: string
                           },
"set_avatar":
{ Args: { "p_photo_id": string }; Returns: undefined
                           },
"set_friend_look_muted":
{ Args: { "p_friend_id": string,"p_muted": boolean }; Returns: undefined
                           },
"set_friend_muted":
{ Args: { "p_friend_id": string,"p_muted": boolean }; Returns: undefined
                           },
"set_invite_code":
{ Args: { "p_code_hash": string,"p_invite_id": string }; Returns: string
                           },
"set_share_preview":
{ Args: { "p_cook_id": string,"p_image_id": string }; Returns: undefined
                           },
"set_version_label":
{ Args: { "p_label": string,"p_version": string }; Returns: {
              "branched_from_version_id": string | null,
"continued_from_cook_id": string | null,
"created_at": string,
"dish_id": string | null,
"dish_matched_by": string | null,
"id": string,
"label": string | null,
"starred_cook_id": string | null,
"updated_at": string,
"user_id": string | null,
"venue_user_id": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "versions"
        isOneToOne: true
        isSetofReturn: false
      } },
"set_wish_shared":
{ Args: { "p_id": string,"p_share_text"?: string,"p_shared": boolean }; Returns: {
              "ancestor_id": string | null,
"cooked_cook_id": string | null,
"created_at": string,
"deleted_at": string | null,
"dish_id": string | null,
"done_at": string | null,
"id": string,
"note": string | null,
"share_text": string | null,
"shared_to_feed": boolean,
"source_cook_id": string | null,
"source_wish_id": string | null,
"title": string,
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "wishes"
        isOneToOne: true
        isSetofReturn: false
      } },
"setup_new_user":
{ Args: { "p_display_name"?: string,"p_timezone"?: string,"p_user_id": string }; Returns: undefined
                           },
"shared_dishes":
{ Args: { "p_before"?: Json,"p_kind"?: string,"p_limit"?: number,"p_user_id": string }; Returns: {
              "dish_key": string,"dish_name": string,"kind": string,"latest_at": string,"my_ancestor": Json,"my_at": string,"my_cook_id": string,"my_excerpt": string,"my_marked_only": boolean,"my_note": string,"my_source_cook_id": string,"my_thumb_path": string,"my_thumb_url": string,"my_wish_id": string,"their_ancestor": Json,"their_at": string,"their_cook_id": string,"their_excerpt": string,"their_marked_only": boolean,"their_share_text": string,"their_source_cook_id": string,"their_thumb_path": string,"their_thumb_url": string,"their_wish_id": string
            }[]
                           },
"show_prompt_card":
{ Args: { "p_kind": string }; Returns: boolean
                           },
"show_suggestion_card":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"star_cook":
{ Args: { "p_cook"?: string,"p_version": string }; Returns: {
              "branched_from_version_id": string | null,
"continued_from_cook_id": string | null,
"created_at": string,
"dish_id": string | null,
"dish_matched_by": string | null,
"id": string,
"label": string | null,
"starred_cook_id": string | null,
"updated_at": string,
"user_id": string | null,
"venue_user_id": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "versions"
        isOneToOne: true
        isSetofReturn: false
      } },
"stop_public_share":
{ Args: { "p_cook_id": string }; Returns: undefined
                           },
"submit_feedback":
{ Args: { "p_app_version": string,"p_id": string,"p_installed": boolean,"p_kind": string,"p_message": string,"p_platform": string,"p_screenshot_count": number }; Returns: undefined
                           },
"submit_join_request":
{ Args: { "p_name": string,"p_source_hash": string,"p_token": string }; Returns: string
                           },
"subscribe_push":
{ Args: { "p_auth_secret": string,"p_endpoint": string,"p_p256dh": string,"p_platform": string }; Returns: undefined
                           },
"suggest_dish_names":
{ Args: { "p_limit"?: number,"p_query": string }; Returns: string[]
                           },
"suggestion_card":
{ Args: Record<PropertyKey, never>; Returns: {
              "display_name": string,"more_mutuals": boolean,"mutual_ids": (string)[],"mutual_names": (string)[],"user_id": string
            }[]
                           },
"text_limits":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"toggle_comment_reaction":
{ Args: { "p_comment_id": string,"p_kind"?: string }; Returns: boolean
                           },
"toggle_reaction":
{ Args: { "p_kind": string,"p_post_id": string }; Returns: boolean
                           },
"track_events":
{ Args: { "p_app_version": string,"p_dropped"?: number,"p_events": Json,"p_installed": boolean,"p_platform": string,"p_user_id": string }; Returns: number
                           },
"track_perf":
{ Args: { "p_app_version": string,"p_build_id": string,"p_installed": boolean,"p_platform": string,"p_samples": Json,"p_user_id": string }; Returns: number
                           },
"unblock_user":
{ Args: { "p_user_id": string }; Returns: undefined
                           },
"unmark_wish_done":
{ Args: { "p_id": string }; Returns: {
              "ancestor_id": string | null,
"cooked_cook_id": string | null,
"created_at": string,
"deleted_at": string | null,
"dish_id": string | null,
"done_at": string | null,
"id": string,
"note": string | null,
"share_text": string | null,
"shared_to_feed": boolean,
"source_cook_id": string | null,
"source_wish_id": string | null,
"title": string,
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "wishes"
        isOneToOne: true
        isSetofReturn: false
      } },
"unsubscribe_push":
{ Args: { "p_endpoint": string }; Returns: undefined
                           },
"update_comment":
{ Args: { "p_id": string,"p_text": string }; Returns: {
              "created_at": string,
"deleted_at": string | null,
"deleted_by": string | null,
"id": string,
"parent_comment_id": string | null,
"post_id": string,
"text": string,
"updated_at": string,
"user_id": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "comments"
        isOneToOne: true
        isSetofReturn: false
      } },
"update_cook":
{ Args: { "p_expected_updated_at": string,"p_fields"?: Json,"p_id": string,"p_photos"?: Json,"p_sources"?: Json }; Returns: {
              "body": string | null,
"cooked_on": string,
"created_at": string,
"deleted_at": string | null,
"distance": string | null,
"edited_at": string | null,
"id": string,
"not_same_dish_key": string | null,
"photo_ratio": string | null,
"published_at": string | null,
"purged_at": string | null,
"status": string,
"subtitle": string | null,
"title": string,
"updated_at": string,
"user_id": string | null,
"version_id": string | null,
"visibility": string,
"wish_id": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "cooks"
        isOneToOne: true
        isSetofReturn: false
      } },
"update_wish_collection_items":
{ Args: { "p_add"?: (string)[],"p_collection_id": string,"p_remove"?: (string)[] }; Returns: {
              "added": number,"removed": number
            }[]
                           },
"upsert_ancestor":
{ Args: { "p_domain": string,"p_embeddable": boolean,"p_fetch_status": string,"p_key": string,"p_kind": string,"p_site_name": string,"p_thumbnail_url": string,"p_title": string,"p_url": string }; Returns: {
              "created_at": string,
"domain": string,
"embeddable": boolean,
"fetch_status": string,
"fetched_at": string,
"id": string,
"key": string,
"kind": string,
"site_name": string | null,
"thumbnail_url": string | null,
"title": string | null,
"updated_at": string,
"url": string
            }
                          SetofOptions: {
        from: "*"
        to: "ancestors"
        isOneToOne: true
        isSetofReturn: false
      } },
"version_history":
{ Args: { "p_version": string }; Returns: {
              "body": string,"cook_id": string,"cooked_on": string,"cover_feed_path": string,"cover_photo_id": string,"cover_thumb_path": string,"diff": Json,"distance": string,"edited_at": string,"is_starred": boolean,"photo_count": number,"published_at": string,"sources": Json,"subtitle": string,"title": string,"visibility": string
            }[]
                           },
"wish_companions":
{ Args: { "p_wish_id": string }; Returns: {
              "cook_id": string,"created_at": string,"display_name": string,"kind": string,"level": string,"user_id": string
            }[]
                           },
"wish_list_social":
{ Args: { "p_ids": (string)[] }; Returns: {
              "also_count": number,"also_name": string,"also_names": (string)[],"also_user_ids": (string)[],"cooked_count": number,"cooked_name": string,"cooked_names": (string)[],"cooked_user_ids": (string)[],"wish_id": string,"you_also": boolean,"you_cooked": boolean
            }[]
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            
          }
        }
} as const
